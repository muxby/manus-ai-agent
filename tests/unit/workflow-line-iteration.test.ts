import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {permissionManager,type PermissionRequest,type PermissionResponse} from '../../src/agent-core/security/permissions';
import {auditService} from '../../src/agent-core/security/audit';
import {globalRegistry} from '../../src/tools/registry';
import {createHistory,decodeDraft,newWorkflowNodeData,prepareDraft,serializeDraft,workflowReducer,type WorkflowGraph} from '../../src/components/workflows/workflowDraft';
import {LINE_ITERATION_FORMAT,FIXED_LINE_ITERATION,planLineIterationInput,readLineIteration} from '../../src/components/workflows/workflowLineIteration';
import {canStopTextWorkflow,previewTextWorkflow,startTextWorkflow,stopTextWorkflow,validateTextWorkflow} from '../../src/components/workflows/textWorkflow';
import {inspectPresetChain,preparePresetInsertion,presetInsertionAnchors} from '../../src/components/workflows/workflowPresetInsertion';
import {inspectNamedSubworkflow} from '../../src/components/workflows/workflowSubworkflowConfiguration';
import {createLineIterationLifetime} from '../../src/components/workflows/lineIterationOwner';
import {useAgentStore,type AgentSession} from '../../src/store/useAgentStore';

const lines=['  line-iteration-private α\t  beta ','  δεύτερη\u200b  line  ',' third '];
const text=lines[0]+'\n\n'+lines[1]+'\n \t \n'+lines[2];
const mapped=['line-iteration-private α beta','δεύτερη\u200b line','third'];
const graph=():WorkflowGraph=>({nodes:[
  {id:'input',type:'UserMessage',position:{x:0,y:0},data:{label:'Input'}},
  {id:'each',type:'ForEachLine',position:{x:0,y:100},data:newWorkflowNodeData('ForEachLine')},
],edges:[{id:'edge',source:'input',target:'each'}]});
const rootOnly=():WorkflowGraph=>({nodes:[graph().nodes[0]],edges:[]});
function ownerFixture(){
  let live=true;const listeners=new Set<()=>void>();
  return {owner:{current:()=>live,subscribeRetirement(callback:()=>void){if(!live)callback();else listeners.add(callback);return ()=>{listeners.delete(callback);};}},
    retire(){if(!live)return;live=false;for(const listener of listeners)listener();listeners.clear();}};
}

describe('fixed inert v4 line iteration configuration',()=>{
  it('adds one explicit fixed terminal, validates v4 transfer, preserves old version 1 Repeat and undo',()=>{
    const initial=createHistory(rootOnly());
    const configured=workflowReducer(initial,{type:'add',node:graph().nodes[1]});
    const connected=workflowReducer(configured,{type:'connect',connection:{source:'input',target:'each',sourceHandle:null,targetHandle:null}});
    expect(validateTextWorkflow(connected.present)).toBeNull();
    const raw=serializeDraft(connected.present);
    expect(JSON.parse(raw)).toMatchObject({version:4,format:LINE_ITERATION_FORMAT,nodes:[
      {type:'UserMessage'},{type:'ForEachLine',data:{lineIteration:FIXED_LINE_ITERATION}},
    ]});
    const decoded=decodeDraft(raw);
    expect(decoded.ok).toBe(true);if('graph' in decoded)expect(serializeDraft(decoded.graph)).toBe(raw);
    expect(prepareDraft(connected.present,true).ok).toBe(true);
    expect(serializeDraft(workflowReducer(workflowReducer(connected,{type:'undo'}),{type:'undo'}).present)).toBe(serializeDraft(initial.present));
    expect(validateTextWorkflow({...rootOnly(),nodes:[...rootOnly().nodes,{id:'repeat',type:'Loop',position:{x:0,y:100},data:{label:'Repeat',repeatCount:2}}],edges:[{id:'e',source:'input',target:'repeat'}]})).toBeNull();
    const legacy=graph();legacy.nodes[1]={id:'each',type:'Loop',position:{x:0,y:100},data:{label:'Repeat',repeatCount:2}};
    expect(JSON.parse(serializeDraft(legacy)).version).toBe(1);
  });
  it('refuses wrong config, version, shape, extra authority, insertion and named composite invocation',()=>{
    for(const bad of [null,{}, {...FIXED_LINE_ITERATION,operation:'arbitrary'}, {...FIXED_LINE_ITERATION,join:'network'}, {...FIXED_LINE_ITERATION,maxLines:6}, {...FIXED_LINE_ITERATION,tool:'shell.exec'}])
      expect(readLineIteration(bad)).toBeNull();
    const value=JSON.parse(serializeDraft(graph()));
    expect(decodeDraft(JSON.stringify({...value,version:1,format:undefined})).ok).toBe(false);
    expect(decodeDraft(JSON.stringify({...value,format:'other-v4'}))).toMatchObject({ok:false,incompatibleVersion:true});
    value.nodes[1].data.lineIteration={...FIXED_LINE_ITERATION,extra:'shell'};
    expect(decodeDraft(JSON.stringify(value)).ok).toBe(false);
    const wrong=graph();wrong.nodes.push({id:'extra',type:'NormalizeWhitespace',position:{x:0,y:200},data:{label:'Extra'}});
    wrong.edges.push({id:'extra-edge',source:'each',target:'extra'});
    expect(validateTextWorkflow(wrong)).toContain('exactly Text input');
    expect(inspectPresetChain(graph()).ok).toBe(false);
    expect(presetInsertionAnchors(graph())).toEqual([]);
    expect(inspectNamedSubworkflow(graph(),'iteration').ok).toBe(false);
    expect(preparePresetInsertion(graph(),rootOnly(),'input',serializeDraft(graph())).ok).toBe(false);
    const hidden=graph();hidden.nodes[0].data.lineIteration=FIXED_LINE_ITERATION;
    expect(prepareDraft(hidden).ok).toBe(false);
  });
  it('validates an immutable exact LF list and conservative count before any operation',()=>{
    expect(planLineIterationInput(text)).toEqual(lines);
    expect(Object.isFrozen(planLineIterationInput(text))).toBe(true);
    for(const invalid of [null,'','one','  \n one\n ', 'a\rb\nc','a\nb\nc\nd\ne\nf','x'.repeat(8193)+'\ny'])
      expect(planLineIterationInput(invalid)).toBeNull();
    expect(previewTextWorkflow(graph(),text)).toEqual([
      'Line 1 of 3 · Normalize whitespace (separate approval)',
      'Line 2 of 3 · Normalize whitespace (separate approval)',
      'Line 3 of 3 · Normalize whitespace (separate approval)',
      'Join normalized lines in input order with one LF (separate approval)',
    ]);
    expect(previewTextWorkflow(graph(),'one')).toEqual([]);
  });
});

describe('sequential local iteration exact permission lifecycle',()=>{
  let requests:Array<{request:PermissionRequest;respond:(response:PermissionResponse)=>void}>;
  let jobs:ReturnType<typeof startTextWorkflow>[];
  const handler=(request:PermissionRequest,respond:(response:PermissionResponse)=>void)=>requests.push({request,respond});
  beforeEach(()=>{requests=[];jobs=[];permissionManager.on('request',handler);});
  afterEach(async()=>{
    for(const job of jobs)job.stop();await Promise.all(jobs.map(job=>job.outcome));
    permissionManager.off('request',handler);vi.restoreAllMocks();vi.unstubAllGlobals();
  });
  const start=(fixture=ownerFixture(),value=text,g=graph())=>{
    const job=startTextWorkflow(g,value,()=>{},fixture.owner);jobs.push(job);return job;
  };
  const requestAt=async(index:number)=>{
    await vi.waitFor(()=>expect(requests).toHaveLength(index+1));
    const item=requests[index];expect(item.request.onceOnly).toBe(true);return item;
  };
  const approve=async(index:number)=>{
    const item=await requestAt(index);item.respond({granted:true,scope:'once'});return item;
  };
  it('runs each exact nonblank line sequentially, never registry/worker/model, and joins only after separate consent',async()=>{
    const spy=vi.spyOn(globalRegistry,'execute'),worker=vi.fn(()=>{throw Error('No Worker');});vi.stubGlobal('Worker',worker);
    const job=start();
    for(let i=0;i<lines.length;i++){
      const item=await requestAt(i);
      expect(item.request.toolName).toBe('Workflow.normalizeWhitespace');
      expect(item.request.preview).toMatchObject({kind:'workflow-line-iteration',phase:'line'});
      expect(Object.isFrozen(item.request)).toBe(true);expect(Object.isFrozen(item.request.preview)).toBe(true);
      expect(Reflect.set(item.request,'preview',{kind:'workflow-line-iteration',phase:'line',content:'wrong'})).toBe(false);
      expect(Reflect.set(item.request.preview!,'content','wrong')).toBe(false);
      expect(JSON.parse(item.request.preview!.content)).toBe(lines[i]);
      expect(item.request.preview!.content).not.toMatch(/[\u007f-\u009f\u2028\u2029\p{Cf}]/u);
      item.respond({granted:true,scope:'once'});
    }
    const join=await requestAt(lines.length);
    expect(join.request.toolName).toBe('Workflow.joinText');
    expect(join.request.preview).toMatchObject({kind:'workflow-line-iteration',phase:'join'});
    expect(JSON.parse(join.request.preview!.content)).toEqual(mapped);
    join.respond({granted:true,scope:'once'});
    await expect(job.outcome).resolves.toEqual({status:'text',output:mapped.join('\n')});
    expect(spy).not.toHaveBeenCalled();expect(worker).not.toHaveBeenCalled();
    const audit=JSON.stringify(await auditService.getLogs());
    expect(audit).not.toContain('line-iteration-private');
  });
  it('refuses invalid input, wrong graph or missing owner before requesting permission',async()=>{
    const wrong=graph();wrong.edges=[];
    for(const job of [start(ownerFixture(),'one'),start(ownerFixture(),'a\nb\nc\nd\ne\nf'),start(ownerFixture(),text,wrong),startTextWorkflow(graph(),text)]){
      expect((await job.outcome).status).toBe('failed');
    }
    expect(requests).toEqual([]);
  });
  it.each([0,1,2,3])('denial at exact operation %s never returns partial output',async(position)=>{
    const job=start();
    for(let i=0;i<position;i++)await approve(i);
    const refused=await requestAt(position);refused.respond({granted:false,scope:'once'});
    const outcome=await job.outcome;expect(outcome.status).toBe('failed');expect(outcome).not.toHaveProperty('output');
    expect(requests).toHaveLength(position+1);
  });
  it('Stop and owner retirement cancel the pending consent and ignore late approval',async()=>{
    let fixture=ownerFixture(),job=start(fixture);await approve(0);
    const second=await requestAt(1);
    expect(canStopTextWorkflow(second.request.signal)).toBe(true);
    expect(stopTextWorkflow(second.request.signal)).toBe(true);
    await expect(job.outcome).resolves.toEqual({status:'cancelled'});
    second.respond({granted:true,scope:'once'});expect(requests).toHaveLength(2);
    requests=[];fixture=ownerFixture();job=start(fixture);await approve(0);await approve(1);await approve(2);
    const join=await requestAt(3);fixture.retire();
    await expect(job.outcome).resolves.toEqual({status:'cancelled'});
    join.respond({granted:true,scope:'once'});expect(requests).toHaveLength(4);
  });
  it('actual owner view/session ABA retires even if the earlier listener already returned',()=>{
    const prior=useAgentStore.getState(),restore={view:prior.view,currentSessionId:prior.currentSessionId,sessions:prior.sessions};
    const session=(id:string):AgentSession=>({id,title:id,status:'idle',timestamp:1});
    const doc=Object.assign(new EventTarget(),{hidden:false}),win=new EventTarget();
    vi.stubGlobal('document',doc);vi.stubGlobal('window',win);
    useAgentStore.setState({view:'workflows',currentSessionId:'a',sessions:[session('a'),session('b')]});
    const off=useAgentStore.subscribe(next=>{if(next.currentSessionId==='b')useAgentStore.getState().setCurrentSession('a');});
    const lifetime=createLineIterationLifetime(),retired=vi.fn();
    try{
      lifetime.owner.subscribeRetirement(retired);
      expect(lifetime.owner.current()).toBe(true);
      useAgentStore.getState().setCurrentSession('b');expect(useAgentStore.getState().currentSessionId).toBe('a');
      expect(lifetime.owner.current()).toBe(false);expect(retired).toHaveBeenCalledOnce();
    }finally{lifetime.dispose();off();useAgentStore.setState(restore);}
  });
});
