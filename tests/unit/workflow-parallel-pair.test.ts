import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {permissionManager,type PermissionRequest,type PermissionResponse} from '../../src/agent-core/security/permissions';
import {globalRegistry} from '../../src/tools/registry';
import {auditService} from '../../src/agent-core/security/audit';
import {useAgentStore} from '../../src/store/useAgentStore';
import {serializeDraft,decodeDraft,prepareDraft,createHistory,workflowReducer,type WorkflowGraph} from '../../src/components/workflows/workflowDraft';
import {loadPresetInventory,saveWorkflowPreset,openWorkflowPreset} from '../../src/components/workflows/workflowPresets';
import {inspectPresetChain,preparePresetInsertion} from '../../src/components/workflows/workflowPresetInsertion';
import {inspectNamedSubworkflow} from '../../src/components/workflows/workflowSubworkflowConfiguration';
import {validateTextWorkflow,previewTextWorkflow,startTextWorkflow,canStopTextWorkflow,stopTextWorkflow} from '../../src/components/workflows/textWorkflow';
import {readParallelPair,parallelConsentPreview,PARALLEL_PAIR_FORMAT,type ParallelPair} from '../../src/components/workflows/workflowParallelPair';
import {MAX_PARALLEL_INPUT,MAX_WORKFLOW_INPUT,runParallelPureText} from '../../src/lib/workflowPureText';
import {PARALLEL_WORKER_TIMEOUT_MS} from '../../src/components/workflows/parallelTextWorkers';
import {createParallelWorkflowLifetime} from '../../src/components/workflows/parallelWorkflowOwner';

const pair:ParallelPair={first:'NormalizeWhitespace',second:'DeduplicateLines',join:'ordered-lf'};
const text='  alpha  \r\n beta\r  alpha  ';
const first='alpha beta alpha',second='  alpha  \n beta';
const graph=(configured=true):WorkflowGraph=>({nodes:[
  {id:'root',type:'UserMessage',data:{label:'Input'},position:{x:0,y:0}},
  {id:'pair',type:'Parallel',data:{label:'Pair',...(configured?{parallelPair:pair}:{})},position:{x:0,y:100}},
],edges:[{id:'edge',source:'root',target:'pair',sourceHandle:null,targetHandle:null,animated:false}]});
const storage=()=>{
  const values=new Map<string,string>();
  return {getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);},removeItem:(key:string)=>{values.delete(key);}};
};
function ownerFixture(){
  let live=true;
  const listeners=new Set<()=>void>();
  return {owner:{current:()=>live,subscribeRetirement(retire:()=>void){listeners.add(retire);return ()=>{listeners.delete(retire);};}},
    retire(){live=false;for(const retire of listeners)retire();},
    restoreForTest(){live=true;},
  };
}

// Adversarial transport fixture only. It never claims genuine worker
// execution; selected Chromium separately requires two actual Workers.
class FakeWorker {
  static instances:FakeWorker[]=[];
  static throwSecond=false;
  static throwTerminate=false;
  static onConstruct:(()=>void)|undefined;
  readonly posts:Record<string,unknown>[]=[];
  onmessage:((event:MessageEvent)=>void)|null=null;
  onerror:(()=>void)|null=null;
  onmessageerror:(()=>void)|null=null;
  terminations=0;
  constructor(readonly url:URL,readonly options:WorkerOptions){
    if(FakeWorker.throwSecond&&FakeWorker.instances.length===1)throw Error('synthetic second worker unavailable');
    FakeWorker.instances.push(this);
    FakeWorker.onConstruct?.();
  }
  postMessage(data:Record<string,unknown>){this.posts.push(structuredClone(data));}
  terminate(){this.terminations++;if(FakeWorker.throwTerminate&&this.options.name==='manus-parallel-first')throw Error('synthetic unconfirmed termination');}
  identity(){
    const {token,branch,operation}=this.posts[0];
    return {token,branch,operation};
  }
  send(data:unknown){this.onmessage?.({data} as MessageEvent);}
  ready(){this.send({...this.identity(),kind:'ready'});}
  result(output:string){this.send({...this.identity(),kind:'result',output});}
}
describe('configured versioned parallel pair',()=>{
  it('keeps legacy Parallel diagram-only, applies exact v3 once and makes it undoable',()=>{
    const old=graph(false),legacy=serializeDraft(old);
    expect(JSON.parse(legacy).version).toBe(1);
    expect(validateTextWorkflow(old)).toMatch(/unsupported steps/);
    const initial=createHistory(old);
    const configured=workflowReducer(initial,{type:'parallel-pair',nodeId:'pair',pair});
    expect(configured.past).toHaveLength(1);
    const raw=serializeDraft(configured.present);
    expect(JSON.parse(raw)).toMatchObject({version:3,format:PARALLEL_PAIR_FORMAT});
    expect(decodeDraft(raw)).toMatchObject({ok:true,graph:configured.present});
    expect(validateTextWorkflow(configured.present)).toBeNull();
    expect(previewTextWorkflow(configured.present)).toEqual([
      'First branch · Normalize whitespace (approval before either worker starts)',
      'Second branch · Remove duplicate lines (both approvals before joint start)',
      'Join text · First, one LF, Second (separate approval after both results)',
    ]);
    expect(serializeDraft(workflowReducer(configured,{type:'undo'}).present)).toBe(legacy);
    expect(serializeDraft(workflowReducer(configured,{type:'parallel-pair',nodeId:'pair',pair:undefined}).present)).toBe(legacy);
    expect(decodeDraft(JSON.stringify({...JSON.parse(raw),version:1}))).toMatchObject({ok:false});
    expect(decodeDraft(JSON.stringify({...JSON.parse(raw),version:4}))).toMatchObject({ok:false,incompatibleVersion:true});
  });
  it('refuses malformed or expanded authority and all unsupported graph shapes',()=>{
    for(const invalid of [null,{...pair,second:pair.first},{...pair,first:'Shell'},{...pair,join:'reverse'},
      {...pair,workerUrl:'https://example.test/worker.js'},{...pair,file:'private.txt'},{...pair,model:'arbitrary'},
      Object.defineProperty({second:pair.second,join:pair.join},'first',{enumerable:true,get(){throw Error('accessor must not run');}})]){
      expect(readParallelPair(invalid)).toBeNull();
    }
    const mixed=graph();mixed.nodes.push({id:'extra',type:'ToolCall',data:{label:'Count'},position:{x:0,y:200}});
    mixed.edges.push({id:'extraedge',source:'pair',target:'extra'});
    expect(validateTextWorkflow(mixed)).toMatch(/exactly Text input/);
    const wrong=graph();wrong.nodes[0].data.parallelPair=pair;
    expect(validateTextWorkflow(wrong)).not.toBeNull();
    expect(prepareDraft(wrong)).toMatchObject({ok:false});
    const invalid=graph();invalid.nodes[1].data.parallelPair={...pair,second:pair.first};
    expect(prepareDraft(invalid)).toMatchObject({ok:false});
    const handle=graph();handle.edges[0].sourceHandle='other';
    expect(validateTextWorkflow(handle)).not.toBeNull();
    const cycle=graph();cycle.edges[0].target='root';
    expect(validateTextWorkflow(cycle)).not.toBeNull();
    const missing=graph();missing.edges=[];
    expect(validateTextWorkflow(missing)).not.toBeNull();
  });
  it('persists the inert configuration but excludes it from insertion and named snapshots',()=>{
    const s=storage(),saved=saveWorkflowPreset(s,loadPresetInventory(s),'Local pair',graph());
    const restored=openWorkflowPreset(s,saved,'Local pair');
    expect(serializeDraft(restored)).toBe(serializeDraft(graph()));
    expect(inspectPresetChain(restored)).toMatchObject({ok:false});
    expect(inspectNamedSubworkflow(restored,'Pair')).toMatchObject({ok:false});
    expect(preparePresetInsertion(restored,graph(false),'root',serializeDraft(restored))).toMatchObject({ok:false});
  });
  it('escapes invisible format and line separator characters reversibly in branch and join previews, not in execution',()=>{
    const input='alpha\u202e\u200b\u2028x\u2029y\udb40\udc01\r\n';
    const expectedFirst=runParallelPureText(pair.first,input);
    const branch=parallelConsentPreview(input);
    const joined=parallelConsentPreview({first:expectedFirst,second:input});
    expect(JSON.parse(branch)).toBe(input);
    expect(JSON.parse(joined)).toEqual({first:expectedFirst,second:input});
    for(const preview of [branch,joined]){
      expect(preview).not.toMatch(/[\u007f-\u009f\u2028\u2029\p{Cf}]/u);
      expect(preview).toContain('\\u202e');expect(preview).toContain('\\u200b');
      expect(preview).toContain('\\u2028');expect(preview).toContain('\\u2029');
    }
  });
  it('uses exact existing pure transforms with CRLF/CR, duplicates, Unicode and bounded join length',()=>{
    expect(runParallelPureText(pair.first,text)).toBe(first);
    expect(runParallelPureText(pair.second,text)).toBe(second);
    expect(runParallelPureText('TrimNonblankLines',' \r\n α  \r  \nβ\n')).toBe('α\nβ');
    const max='a'.repeat(MAX_PARALLEL_INPUT);
    expect(runParallelPureText(pair.first,max).length+1+runParallelPureText(pair.second,max).length).toBeLessThanOrEqual(MAX_WORKFLOW_INPUT);
  });
});

describe('parallel worker and exact permission lifecycle (transport fixtures, not worker runtime proof)',()=>{
  let requests:Array<{request:PermissionRequest;respond:(response:PermissionResponse)=>void}>;
  let jobs:ReturnType<typeof startTextWorkflow>[];
  const handler=(request:PermissionRequest,respond:(response:PermissionResponse)=>void)=>requests.push({request,respond});
  beforeEach(()=>{
    requests=[];jobs=[];FakeWorker.instances=[];FakeWorker.throwSecond=false;FakeWorker.throwTerminate=false;FakeWorker.onConstruct=undefined;
    vi.stubGlobal('Worker',FakeWorker);
    permissionManager.on('request',handler);
  });
  afterEach(async()=>{
    for(const job of jobs)job.stop();
    await Promise.all(jobs.map(job=>job.outcome));
    permissionManager.off('request',handler);
    vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals();
  });
  const start=(fixture=ownerFixture(),value=text,g=graph())=>{
    const job=startTextWorkflow(g,value,()=>{},fixture.owner);jobs.push(job);return job;
  };
  const requestAt=async(index:number)=>{
    await vi.waitFor(()=>expect(requests).toHaveLength(index+1));
    const value=requests[index];
    expect(value.request.onceOnly).toBe(true);
    return value;
  };
  const allow=async(index:number,phase:'first'|'second'|'join')=>{
    const item=await requestAt(index);
    expect(item.request.preview).toMatchObject({kind:'workflow-parallel',phase});
    item.respond({granted:true,scope:'once'});
    return item;
  };
  const prepare=async()=>{
    await allow(0,'first');
    expect(FakeWorker.instances).toHaveLength(0);
    await allow(1,'second');
    await vi.waitFor(()=>expect(FakeWorker.instances.map(worker=>worker.posts.length)).toEqual([1,1]));
    return FakeWorker.instances;
  };
  const startBoth=async()=>{
    const [a,b]=await prepare();
    expect(a).not.toBe(b);
    expect(a.posts[0]).toMatchObject({kind:'prepare',branch:'first',operation:pair.first,text});
    expect(b.posts[0]).toMatchObject({kind:'prepare',branch:'second',operation:pair.second,text});
    expect(a.posts[0].token).toBe(b.posts[0].token);
    b.ready();expect(a.posts).toHaveLength(1);expect(b.posts).toHaveLength(1);
    a.ready();
    expect(a.posts[1]).toMatchObject({kind:'start',branch:'first'});
    expect(b.posts[1]).toMatchObject({kind:'start',branch:'second'});
    return [a,b] as const;
  };
  it('denies legacy, unsupported, missing owner or oversized input before any approval',async()=>{
    for(const job of [start(ownerFixture(),text,graph(false)),start(ownerFixture(),'x'.repeat(MAX_PARALLEL_INPUT+1)),
      startTextWorkflow(graph(),text)]){
      expect((await job.outcome).status).toBe('failed');
    }
    expect(requests).toEqual([]);expect(FakeWorker.instances).toEqual([]);
  });
  it.each([0,1])('never constructs a worker when branch approval %s is denied',async(index)=>{
    const job=start();
    if(index===1)await allow(0,'first');
    const item=await requestAt(index);
    expect(JSON.parse(item.request.preview!.content)).toBe(text);
    item.respond({granted:false,scope:'once'});
    await expect(job.outcome).resolves.toMatchObject({status:'failed',message:expect.stringContaining('Neither parallel worker')});
    expect(FakeWorker.instances).toEqual([]);
  });
  it('excludes remembered scope and aborts pending exact approvals without a worker or replay',async()=>{
    const job=start();
    const firstPrompt=await requestAt(0);
    firstPrompt.respond({granted:true,scope:'always'});
    await expect(job.outcome).resolves.toMatchObject({status:'failed'});
    requests=[];
    const later=start();
    await allow(0,'first');
    const secondPrompt=await requestAt(1);
    expect(canStopTextWorkflow(secondPrompt.request.signal)).toBe(true);
    expect(stopTextWorkflow(secondPrompt.request.signal)).toBe(true);
    await expect(later.outcome).resolves.toEqual({status:'cancelled'});
    secondPrompt.respond({granted:true,scope:'once'});
    expect(FakeWorker.instances).toEqual([]);
    expect(requests).toHaveLength(2);
  });
  it('uses separate contexts, waits for both READY, retains configured order, and needs a third exact approval',async()=>{
    const spy=vi.spyOn(globalRegistry,'execute');
    const job=start();
    const [a,b]=await startBoth();
    expect(requests.map(item=>JSON.parse(item.request.preview!.content))).toEqual([text,text]);
    b.result(second);expect(requests).toHaveLength(2);
    a.result(first);
    const join=await requestAt(2);
    expect(join.request.preview).toMatchObject({kind:'workflow-parallel',phase:'join'});
    expect(JSON.parse(join.request.preview!.content)).toEqual({first,second});
    expect(a.terminations).toBe(1);expect(b.terminations).toBe(1);
    join.respond({granted:true,scope:'once'});
    await expect(job.outcome).resolves.toEqual({status:'text',output:first+'\n'+second});
    expect(spy).not.toHaveBeenCalled();
    const audit=JSON.stringify(await auditService.getLogs());
    expect(audit).not.toContain('alpha');expect(audit).not.toContain('beta');
    expect(requests.map(item=>item.request.toolName)).toEqual(['Workflow.normalizeWhitespace','Workflow.deduplicateLines','Workflow.joinText']);
  });
  it.each(['deny','stop'] as const)('discards both computed results if Join is %s',async(choice)=>{
    const job=start(),[a,b]=await startBoth();
    a.result(first);b.result(second);
    const join=await requestAt(2);
    if(choice==='deny')join.respond({granted:false,scope:'once'});else job.stop();
    expect((await job.outcome).status).toBe(choice==='deny'?'failed':'cancelled');
    expect(a.terminations).toBe(1);expect(b.terminations).toBe(1);
  });
  it('terminates a constructed peer if the second worker cannot be constructed, with no text sent',async()=>{
    FakeWorker.throwSecond=true;
    const job=start();await allow(0,'first');await allow(1,'second');
    await expect(job.outcome).resolves.toMatchObject({status:'failed'});
    expect(FakeWorker.instances).toHaveLength(1);
    expect(FakeWorker.instances[0].posts).toEqual([]);
    expect(FakeWorker.instances[0].terminations).toBe(1);
    expect(requests).toHaveLength(2);
  });
  it('refuses unavailable dedicated workers before approval, with no fallback',async()=>{
    vi.stubGlobal('Worker',undefined);
    await expect(start().outcome).resolves.toMatchObject({status:'failed',message:expect.stringContaining('unavailable')});
    expect(requests).toEqual([]);expect(FakeWorker.instances).toEqual([]);
  });
  it('retires even a worker constructor interrupted by synchronous owner revocation',async()=>{
    const fixture=ownerFixture();
    FakeWorker.onConstruct=()=>fixture.retire();
    const job=start(fixture);await allow(0,'first');await allow(1,'second');
    await expect(job.outcome).resolves.toEqual({status:'cancelled'});
    expect(FakeWorker.instances).toHaveLength(1);
    expect(FakeWorker.instances[0].posts).toEqual([]);
    expect(FakeWorker.instances[0].terminations).toBe(1);
  });
  it.each(['wrong-token','wrong-branch','duplicate-ready','early-result','wrong-operation','duplicate-result','oversized','malformed','worker-error','message-error'] as const)('fails closed and terminates both workers on %s',async(kind)=>{
    const job=start(),[a,b]=await prepare();
    if(kind==='wrong-token')a.send({...a.identity(),token:'wrong',kind:'ready'});
    else if(kind==='wrong-branch')a.send({...a.identity(),branch:'second',kind:'ready'});
    else if(kind==='duplicate-ready'){a.ready();a.ready();}
    else if(kind==='early-result')a.result(first);
    else if(kind==='wrong-operation')a.send({...a.identity(),operation:'TrimNonblankLines',kind:'ready'});
    else if(kind==='duplicate-result'){a.ready();b.ready();a.result(first);a.result(first);}
    else if(kind==='oversized'){a.ready();b.ready();a.result('x'.repeat(text.length+1));}
    else if(kind==='malformed')a.send({...a.identity(),kind:'ready',url:'https://example.test'});
    else if(kind==='worker-error')a.onerror?.();
    else a.onmessageerror?.();
    await expect(job.outcome).resolves.toMatchObject({status:'failed'});
    expect(a.terminations).toBe(1);expect(b.terminations).toBe(1);expect(requests).toHaveLength(2);
  });
  it('rejects timed-out worker preparation without fallback or Join',async()=>{
    vi.useFakeTimers();
    const job=start(),[a,b]=await prepare();
    a.ready();
    await vi.advanceTimersByTimeAsync(PARALLEL_WORKER_TIMEOUT_MS);
    await expect(job.outcome).resolves.toMatchObject({status:'failed'});
    expect(a.terminations).toBe(1);expect(b.terminations).toBe(1);
    expect(requests).toHaveLength(2);
  });
  it('refuses a queued result after the absolute deadline even before its overdue timer callback',async()=>{
    const clock=vi.spyOn(performance,'now').mockReturnValue(100);
    const job=start(),[a,b]=await startBoth();
    a.result(first);
    // Advance only the monotonic observation, not timers: the renderer can
    // receive this queued message before an overdue timeout callback.
    clock.mockReturnValue(100+PARALLEL_WORKER_TIMEOUT_MS+1);
    b.result(second);
    await expect(job.outcome).resolves.toMatchObject({status:'failed',message:expect.stringContaining('timed out')});
    expect(a.terminations).toBe(1);expect(b.terminations).toBe(1);
    expect(requests).toHaveLength(2);
  });
  it('retires active workers on exact owner loss, even if the old owner appears to return, and ignores late callbacks',async()=>{
    const fixture=ownerFixture(),job=start(fixture),[a,b]=await startBoth();
    const lateA=a.onmessage!,lateB=b.onmessage!;
    fixture.retire();fixture.restoreForTest();
    lateA({data:{...a.identity(),kind:'result',output:first}} as MessageEvent);
    lateB({data:{...b.identity(),kind:'result',output:second}} as MessageEvent);
    await expect(job.outcome).resolves.toEqual({status:'cancelled'});
    expect(a.terminations).toBe(1);expect(b.terminations).toBe(1);expect(requests).toHaveLength(2);
  });
  it('the actual editor lifetime retires on a same-turn view ABA',()=>{
    const doc=Object.assign(new EventTarget(),{hidden:false}),win=new EventTarget();
    vi.stubGlobal('document',doc);vi.stubGlobal('window',win);
    const store=useAgentStore.getState(),previous=store.view;
    store.setView('workflows');
    const lifetime=createParallelWorkflowLifetime(),retire=vi.fn();
    try{
      lifetime.owner.subscribeRetirement(retire);
      expect(lifetime.owner.current()).toBe(true);
      store.setView('settings');store.setView('workflows');
      expect(lifetime.owner.current()).toBe(false);
      expect(retire).toHaveBeenCalledOnce();
    }finally{lifetime.dispose();store.setView(previous);}
  });
  // Keep this last: the deliberate unconfirmed termination must prevent
  // further parallel execution within this renderer, until it is reopened.
  it('reports unconfirmed worker termination and refuses another pair before approvals',async()=>{
    const job=start(),[a,b]=await startBoth();
    FakeWorker.throwTerminate=true;
    job.stop();
    await expect(job.outcome).resolves.toMatchObject({status:'failed',stopUnconfirmed:true,message:expect.stringContaining('Could not confirm')});
    expect(a.terminations).toBe(1);expect(b.terminations).toBe(1);
    requests=[];
    const retry=start();
    await expect(retry.outcome).resolves.toMatchObject({status:'failed',message:expect.stringContaining('Reopen the app')});
    expect(requests).toEqual([]);expect(FakeWorker.instances).toHaveLength(2);
  });
});
