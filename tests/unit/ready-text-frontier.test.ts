import {describe,expect,it,vi} from 'vitest';
import {readyTextFrontier} from '../../src/agent-core/workflows/readyTextFrontier';
import {prepareAgentPreset} from '../../src/agent-core/agentWorkflowPreset';
import {startTextWorkflow} from '../../src/agent-core/workflows/WorkflowRunner';
import {getWorkflowTextTool,prepareWorkflowTextInput} from '../../src/tools/workflowTextTools';
import {runParallelPureText} from '../../src/lib/workflowPureText';
import {type WorkflowGraph,type WorkflowNodeKind,serializeDraft} from '../../src/components/workflows/workflowDraft';
const op=(id:string,name:string,parents:string[],when?:string)=>({id,name,parents:parents.map(nodeId=>({nodeId})),when});
const a='Workflow.normalizeWhitespace',b='Workflow.deduplicateLines';
const node=(id:string,type:WorkflowNodeKind)=>({id,type,position:{x:0,y:0},data:{label:type}});
const edge=(source:string,target:string,sourceHandle?:string,targetHandle?:string)=>({id:source+target,source,target,sourceHandle,targetHandle});
const g:WorkflowGraph={nodes:[node('r','UserMessage'),node('s','SplitFirstLine'),node('a','NormalizeWhitespace'),node('b','DeduplicateLines'),
  node('c','TrimNonblankLines'),node('j','JoinText'),node('z','ToolCall')],
  edges:[edge('r','s'),edge('s','a','first-line'),edge('s','b','rest'),edge('a','c'),edge('c','j',undefined,'first'),edge('b','j',undefined,'second'),edge('j','z')]};
describe('bounded ready frontier',()=>{
  it('never batches nonready, conditional or non-allowlisted operations; remains bounded at two',()=>{
    const ops=[op('a',a,['r']),op('b',b,['a']),op('c',b,['r']),op('d',a,['r'],'match'),op('e','Utility.wordCount',['r'])];
    const plan=readyTextFrontier('r',ops,[])!;
    expect(plan.steps.map(s=>s.id)).toEqual(['a','c','b','d','e']);
    expect(plan.batches).toEqual([{first:'a',second:'c',firstKind:'NormalizeWhitespace',secondKind:'DeduplicateLines'}]);
    expect(readyTextFrontier('r',[op('a',a,['b']),op('b',b,['a'])],[])).toBeUndefined();
    expect(readyTextFrontier('r',[op('a',a,['r']),op('a',b,['r'])],[])).toBeUndefined();
    expect(readyTextFrontier('r',Array.from({length:7},(_,i)=>op('n'+i,a,['r'])),[])).toBeUndefined();
  });
  it('releases two distinct named-port inputs, then an intermediate step and honest join, without a direct diamond',async()=>{
    const text='  Alpha   beta  \nGamma\nGamma\nDelta',inventory=JSON.stringify({version:1,entries:[{name:'Fork',diagram:serializeDraft(g)}]});
    const selected=prepareAgentPreset({name:'Fork',text},{getItem:()=>inventory});
    const signal=new AbortController().signal,seen:{name:string;raw:unknown}[]=[];
    const ctx={sessionId:'unit',signal,workingDirectory:'',onProgress:()=>{}};
    const invoke=vi.fn(async(name:string,raw:unknown)=>{seen.push({name,raw});return getWorkflowTextTool(name)!.tool.execute(prepareWorkflowTextInput(name,raw),ctx);});
    const invokeWorkers=vi.fn(async(batch:any,inputs:any)=>({status:'texts' as const,first:runParallelPureText(batch.firstKind,inputs.first),
      second:runParallelPureText(batch.secondKind,inputs.second)}));
    expect(await startTextWorkflow(selected.graph,text,()=>{},undefined,{signal,current:()=>true,invoke,invokeWorkers}).outcome).toEqual({status:'done',words:4});
    expect(invokeWorkers.mock.calls[0][1]).toEqual({first:'  Alpha   beta  ',second:'Gamma\nGamma\nDelta'});
    expect(seen.map(x=>x.name)).toEqual(['Workflow.splitFirstLine','Workflow.trimNonblankLines','Workflow.joinText','Utility.wordCount']);
    expect(seen[2].raw).toEqual({first:'Alpha beta',second:'Gamma\nDelta'});
  });
});
