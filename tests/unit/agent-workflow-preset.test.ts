import {decodeAgentPresetProposal} from '../../src/agent-core/agentWorkflowPreset';
import {workflowPresetNoProposal,workflowPresetStopped} from '../../src/agent-core/agentWorkflowPresetTool';
import {describe,expect,it,vi} from 'vitest';
import {parseAgentWorkflowRequest,presetTaskObjective,prepareAgentPreset,requestsAgentWorkflowPreset,RunAgentPresetTool,workflowPresetInvalid} from '../../src/agent-core/agentWorkflowPreset';
import {WORKFLOW_PRESETS_KEY} from '../../src/components/workflows/workflowPresets';
import {globalRegistry} from '../../src/tools/registry';
import {startTextWorkflow} from '../../src/components/workflows/textWorkflow';
import {getWorkflowTextTool,prepareWorkflowTextInput} from '../../src/tools/workflowTextTools';
import {PermissionManager,type PermissionRequest,type PermissionResponse} from '../../src/agent-core/security/permissions';
import type {WorkflowGraph,WorkflowNodeKind} from '../../src/components/workflows/workflowDraft';

function graph(kinds:WorkflowNodeKind[]=['UserMessage','TrimNonblankLines','DeduplicateLines','ToolCall']):WorkflowGraph{
  const nodes=kinds.map((type,i)=>({id:'n'+i,type,position:{x:50,y:i*80},data:{label:type}}));
  return {nodes,edges:nodes.slice(1).map((node,i)=>({id:'e'+i,source:nodes[i].id,target:node.id}))};
}
function inventory(g=graph()){
  const value=JSON.stringify({version:1,entries:[{name:'Clean lines',diagram:JSON.stringify({version:1,...g})}]});
  return {getItem:(key:string)=>key===WORKFLOW_PRESETS_KEY?value:null};
}
const command='Use Workflow.runTextPreset with arguments: {"name":"Clean lines","text":" a  \\n a  \\n two "}';
describe('explicit saved text preset task',()=>{
  it('accepts only one complete named task and exact bounded literal input',()=>{
    expect(parseAgentWorkflowRequest(command)).toEqual({name:'Clean lines',text:' a  \n a  \n two '});
    expect(presetTaskObjective('Clean lines',' a  \n a  \n two ')).toBe(command);
    expect(requestsAgentWorkflowPreset('What is Workflow.runTextPreset?')).toBe(false);
    expect(parseAgentWorkflowRequest('A quoted example: '+command)).toBeUndefined();
    for(const raw of [
      '{"name":"Clean lines","name":"Other","text":"a"}',
      '{"name":"Clean lines","te\\u0078t":"a","text":"b"}',
      '{"name":"Clean lines","text":"a","extra":"b"}',
      '{"name":"Clean lines","text":"a"} trailing',
      '{"name":"Clean lines","text":42}',
      '{"name":"Clean lines","text":"\\u200Ftext"}',
      '{"name":"Clean lines","text":"  "}',
    ])expect(()=>parseAgentWorkflowRequest('Use Workflow.runTextPreset with arguments: '+raw)).toThrow(workflowPresetInvalid);
    expect(()=>presetTaskObjective('Clean lines','🍎'.repeat(513))).toThrow(workflowPresetInvalid);
    expect(()=>parseAgentWorkflowRequest('Use Workflow.runTextPreset with the saved preset')).toThrow(workflowPresetInvalid);
    expect(()=>parseAgentWorkflowRequest(command.replace('Workflow.runTextPreset','workflow.runTextPreset'))).toThrow(workflowPresetInvalid);
    expect(parseAgentWorkflowRequest(command.replace('Use','RUN'))).toEqual(parseAgentWorkflowRequest(command));
  });
  it('binds a frozen exact linear graph and refuses branch, worker, loop and absent choices',()=>{
    const request=parseAgentWorkflowRequest(command)!;
    const r=prepareAgentPreset(request,inventory());
    expect(r.plan).toEqual(['Trim nonblank lines','Remove duplicate lines','Word count']);
    expect(Object.isFrozen(r.graph.nodes)).toBe(true);
    expect(Object.isFrozen(r.graph.nodes[1].data)).toBe(true);
    expect(()=>prepareAgentPreset({...request,name:'Wrong'},inventory())).toThrow(/no longer available/);
    const fork=graph();fork.edges[2]={id:'fork',source:'n1',target:'n3'};
    expect(()=>prepareAgentPreset(request,inventory(fork))).toThrow(workflowPresetInvalid);
    expect(()=>prepareAgentPreset(request,inventory(graph(['UserMessage','Parallel'])))).toThrow();
    expect(()=>prepareAgentPreset(request,inventory(graph(['UserMessage','Loop'])))).toThrow();
    expect(()=>prepareAgentPreset(request,inventory(graph(['UserMessage','ToolCall','TrimNonblankLines'])))).toThrow(workflowPresetInvalid);
  });
  it('uses the existing text engine operations in order with a closed final count and no extra worker',async()=>{
    const r=prepareAgentPreset(parseAgentWorkflowRequest(command)!,inventory()),signal=new AbortController().signal;
    const ctx={sessionId:'test',signal,workingDirectory:'',onProgress:()=>{}};
    const invoke=vi.fn(async(name:string,input:unknown)=>getWorkflowTextTool(name)!.tool.execute(prepareWorkflowTextInput(name,input),ctx));
    const result=await startTextWorkflow(r.graph,r.request.text,()=>{},undefined,{signal,current:()=>true,invoke}).outcome;
    expect(result).toEqual({status:'done',words:2});
    expect(invoke.mock.calls.map(call=>call[0])).toEqual(['Workflow.trimNonblankLines','Workflow.deduplicateLines','Utility.wordCount']);
    expect(invoke.mock.calls.map(call=>call[1])).toEqual([{text:' a  \n a  \n two '},{text:'a\na\ntwo'},{text:'a\ntwo'}]);
  });
  it('does not proceed to a later exact engine step if ownership retires',async()=>{
    const r=prepareAgentPreset(parseAgentWorkflowRequest(command)!,inventory()),signal=new AbortController().signal;
    let owned=true;
    const invoke=vi.fn(async()=>{owned=false;return {success:true,output:'a\na\ntwo',duration_ms:0};});
    expect(await startTextWorkflow(r.graph,r.request.text,()=>{},undefined,{signal,current:()=>owned,invoke}).outcome).toEqual({status:'cancelled'});
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it('registers only the explicit preset bridge and refuses direct or guessed registry execution without its task grant',async()=>{
    expect(globalRegistry.getByName('Workflow.runTextPreset')).toBe(RunAgentPresetTool);
    expect(globalRegistry.getByName('Workflow.trimNonblankLines')).toBeUndefined();
    const ctx={sessionId:'test',runId:'run',signal:new AbortController().signal,workingDirectory:'',onProgress:()=>{}};
    expect((await RunAgentPresetTool.execute({name:'Clean lines'},ctx)).success).toBe(false);
    expect((await globalRegistry.execute('Workflow.runTextPreset',{name:'Clean lines'},ctx)).success).toBe(false);
    expect((await globalRegistry.execute('Workflow.trimNonblankLines',{text:' a '},ctx,'agent-text-workflow-step')).success).toBe(false);
  });
  it('requires an exact frozen one-use plan/step permission even with a remembered allow',async()=>{
    const m=new PermissionManager(),signal=new AbortController().signal;
    m.addPermission({id:'existing',tool_category:'agent-workflow:plan',scope:'always',granted:true,granted_at:1});
    const seen=vi.fn((req:PermissionRequest,respond:(response:PermissionResponse)=>void)=>{expect(Object.isFrozen(req)).toBe(true);expect(Object.isFrozen(req.preview)).toBe(true);respond({granted:true,scope:'once'});});
    m.on('request',seen);
    const preview={kind:'agent-workflow' as const,owner:'session',content:'{"preset":"Clean lines"}'};
    expect(await m.checkPermission('Workflow.runTextPreset','agent-workflow:plan','Review',signal,false,preview)).toBe(false);
    expect(await m.checkPermission('Workflow.runTextPreset','agent-workflow:plan','Review',signal,true,{...preview,content:''})).toBe(false);
    expect(await m.checkPermission('Code.executeBash','agent-workflow:step','Review',signal,true,preview)).toBe(false);
    expect(seen).not.toHaveBeenCalled();
    expect(await m.checkPermission('Workflow.runTextPreset','agent-workflow:plan','Review',signal,true,preview)).toBe(true);
    expect(await m.checkPermission('Workflow.trimNonblankLines','agent-workflow:step','Review',signal,true,preview)).toBe(true);
    expect(seen).toHaveBeenCalledTimes(2);
  });
});

describe('typed selected workflow proposal is not a workflow grant',()=>{
  it('maps only an exact returned reference and stops explicit model refusal before any plan',()=>{
    expect(decodeAgentPresetProposal(JSON.stringify({kind:'invoke',action:'Workflow.runTextPreset',reference:'Clean lines'}),'Clean lines')).toEqual({name:'Clean lines'});
    expect(()=>decodeAgentPresetProposal(JSON.stringify({kind:'refuse',action:'',reference:''}),'Clean lines')).toThrow(workflowPresetNoProposal);
  });
  it('refuses the actual V2 shorthand, legacy textual action, wrong tool/name, extras and duplicate fields without rescue',()=>{
    const selected='Split training notes',action='Workflow.runTextPreset';
    const good=JSON.stringify({kind:'invoke',action,reference:selected});
    for(const raw of [`Workflow.runTextPreset "Split training notes"`,
      'Action: '+action+'\nAction Input: '+JSON.stringify({name:selected}),
      JSON.stringify({kind:'invoke',action:'MCP.callSelectedLocal',reference:selected}),
      JSON.stringify({kind:'invoke',action,reference:selected+' '}),
      JSON.stringify({kind:'refuse',action:'',reference:selected}),
      JSON.stringify({kind:'invoke',action,reference:selected,text:'injected'}),
      good.replace('"reference":','"reference":"another","reference":'),good+' extra']){
      expect(()=>decodeAgentPresetProposal(raw,selected)).toThrow(workflowPresetStopped);
    }
  });
});
