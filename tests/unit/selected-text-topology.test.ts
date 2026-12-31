import { describe,expect,it,vi } from 'vitest';
import {prepareAgentPreset} from '../../src/agent-core/agentWorkflowPreset';
import {serializeDraft,type WorkflowGraph,type WorkflowNodeKind} from '../../src/components/workflows/workflowDraft';
import {startTextWorkflow} from '../../src/components/workflows/textWorkflow';
import {findTextDiamonds} from '../../src/agent-core/workflows/selectedTextTopology';
import {getWorkflowTextTool,prepareWorkflowTextInput} from '../../src/tools/workflowTextTools';
const node=(id:string,type:WorkflowNodeKind,data:Record<string,unknown>={}):WorkflowGraph['nodes'][number]=>({id,type,position:{x:20,y:40},data:{label:type,...data}});
const edge=(source:string,target:string,sourceHandle?:string,targetHandle?:string)=>({id:source+'_'+target,source,target,sourceHandle,targetHandle});
const input=node('r','UserMessage');
const prepare=(g:WorkflowGraph,text=' a   b \n a   b ')=>
  prepareAgentPreset({name:'Route',text},{getItem:()=>JSON.stringify({version:1,entries:[{name:'Route',diagram:serializeDraft(g)}]})});
function diamond():WorkflowGraph{
  return {nodes:[input,node('join','JoinText'),node('z','TrimNonblankLines'),node('a','NormalizeWhitespace'),node('out','ToolCall')],
    edges:[edge('r','a'),edge('r','z'),edge('a','join',undefined,'second'),edge('z','join',undefined,'first'),edge('join','out')]};
}
function options(){
  const signal=new AbortController().signal;
  const invoke=vi.fn(async(name:string,raw:unknown)=>{
    const tool=getWorkflowTextTool(name)!;
    return tool.tool.execute(prepareWorkflowTextInput(name,raw),{sessionId:'unit',workingDirectory:'',signal,onProgress:()=>{}});
  });
  return {signal,current:()=>true,invoke};
}
describe('selected bounded graph in a normal workflow task',()=>{
  it('binds graph links, explicit ordered join ports and only one terminal result',async()=>{
    const g=diamond(),r=prepare(g),opts=options();
    expect(r.topology.mode).toBe('control-flow');
    expect(findTextDiamonds(g)).toEqual([{source:'r',first:'z',second:'a',join:'join',firstKind:'TrimNonblankLines',secondKind:'NormalizeWhitespace'}]);
    expect(r.topology.links).toContainEqual({from:'z',to:'join',input:'first'});
    const patch=vi.fn(async(..._args:unknown[])=>({status:'texts' as const,first:'first value',second:'second value'}));
    expect(await startTextWorkflow(r.graph,r.request.text,()=>{},undefined,{...opts,invokeWorkers:patch}).outcome).toEqual({status:'done',words:4});
    expect(patch).toHaveBeenCalledOnce();
    expect(patch.mock.calls[0]).toEqual([{first:'z',second:'a',firstKind:'TrimNonblankLines',secondKind:'NormalizeWhitespace'},
      {first:r.request.text,second:r.request.text},{first:1,second:2}]);
    expect(opts.invoke.mock.calls.map(c=>c[0])).toEqual(['Workflow.joinText','Utility.wordCount']);
    expect(()=>prepare({...g,edges:g.edges.filter(e=>e.source!=='z')})).toThrow();
  });
  it('does not produce a downstream result on failed or retired worker island',async()=>{
    const r=prepare(diamond()),opts=options();
    expect(await startTextWorkflow(r.graph,r.request.text,()=>{},undefined,{...opts,invokeWorkers:async()=>({status:'cancelled'})}).outcome)
      .toEqual({status:'cancelled'});
    expect(opts.invoke).not.toHaveBeenCalled();
  });
  it('does not move incompatible sources or multiply-consumed branches to workers',()=>{
    const original=diamond();
    expect(findTextDiamonds({...original,edges:[...original.edges,edge('a','extra')]})).toEqual([]);
    expect(findTextDiamonds({...original,edges:original.edges.map(e=>e.target==='a'?{...e,sourceHandle:'rest'}:e)})).toEqual([]);
  });
  it.each([['x reached','Utility.wordCount','done'],['no match','Utility.slugify','text']])('runs only the selected condition arm: %s',async(text,last,status)=>{
    const g={nodes:[input,node('pred','Condition',{conditionLiteral:'x'}),node('yes','ToolCall'),node('no','CreateSlug')],
      edges:[edge('r','pred'),edge('pred','yes','match'),edge('pred','no','otherwise')]};
    const r=prepare(g,text),o=options(),result=await startTextWorkflow(r.graph,text,()=>{},undefined,o).outcome;
    expect(result.status).toBe(status);
    expect(o.invoke.mock.calls.map(c=>c[0])).toEqual(['Workflow.containsLiteral',last]);
  });
  it('expands a deeply frozen subworkflow with a bounded repeat and a real review step',async()=>{
    const g={nodes:[input,node('child','SubWorkflow',{subworkflow:{name:'Copies',steps:[{kind:'Loop',copies:3}]}}),node('review','ReviewText')],
      edges:[edge('r','child'),edge('child','review')]};
    const r=prepare(g,'x'),o=options();
    expect(Object.isFrozen(r.graph.nodes.find(n=>n.id==='child')!.data.subworkflow!.steps[0])).toBe(true);
    expect(await startTextWorkflow(r.graph,'x',()=>{},undefined,o).outcome).toEqual({status:'text',output:'x\nx\nx'});
    expect(o.invoke.mock.calls.map(c=>c[0])).toEqual(['Workflow.appendRepeatCopy','Workflow.appendRepeatCopy','Workflow.reviewText']);
  });
});
