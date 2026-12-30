import {afterEach,beforeAll,describe,it,expect,vi} from 'vitest';
import {testObservation} from './fixtures/team-observation';
import * as testRegistry from '../../src/tools/registry';
vi.mock('../../src/tools/registry',async()=>{
  const {verifyTestObservation}=await import('./fixtures/team-observation');
  return {verifyAssignedUtilityRegistryObservation:verifyTestObservation};
});
// Load the fixture module before virtual-time tests begin; the runtime's
// bounded dynamic import resolves to this TEST-ONLY verifier in this suite.
beforeAll(()=>expect('verifyAssignedUtilityRegistryObservation' in testRegistry && typeof testRegistry.verifyAssignedUtilityRegistryObservation).toBe('function'));
import {prepareHeldIndependentUtility,inspectHeldIndependentWorker} from '../../src/agent-core/genuineTeamDefaultRoute';
import type {HeldIndependentUtilityCandidate} from '../../src/agent-core/genuineTeamDefaultRoute';
import {createTeamRun,claimTeamPhaseEffect} from '../../src/agent-core/genuineTeamRuntime';
import type {PhaseDone,TeamOwnerPins,TeamUtilityOutcome} from '../../src/agent-core/genuineTeamRuntime';
import {encodeComposerBrief} from '../../src/agent-core/composerBrief';
import {composerTextOnly} from '../../src/agent-core/textOnly';
import {WordCountTool,SlugifyTool} from '../../src/tools/utilities';
import type {Tool} from '../../src/agent-core/types';

type Input=Parameters<typeof prepareHeldIndependentUtility>[0];
type Scope=Parameters<typeof createTeamRun>[0];
type Lease=Parameters<Scope['ask']>[1];
type Request=Parameters<Scope['ask']>[0];
type Outcome=Awaited<ReturnType<ReturnType<typeof createTeamRun>['run']>>;
const offered:readonly Tool[]=[WordCountTool,SlugifyTool];
const lookup=(name:string)=>offered.find(tool=>tool.name===name);
const explicit=(name:string,text:string)=>'/review Use '+name+' with arguments: '+JSON.stringify({text});
let port=24000;
function input(payload=explicit('Utility.wordCount','red fox'),override:Partial<Input>={}):Input{
  return {payload,source:'direct',historyIsolated:false,attachmentBound:false,noteBound:false,privateFileBound:false,
    readWorkspaceSelected:false,outputFolderSelected:false,
    local:{provider:'ollama',model:'qwen2.5:1.5b',endpoint:'http://127.0.0.1:'+ ++port},candidateCount:1,...override};
}
function candidate(value:Input){
  const r=prepareHeldIndependentUtility(value,offered,lookup);
  if(r.kind!=='held-candidate')throw new Error('Expected exact held route candidate, not a runtime approval.');
  return r.candidate;
}
const ok=<T>(l:Lease,value:T):PhaseDone<T>=>({receipt:l.receipt,kind:'ok',value});
const end=(l:Lease):PhaseDone<never>=>({receipt:l.receipt,kind:'ended'});

// Synthetic source fixture only. Actual held kernel is exercised by these
// authored tests if later run; all provider/consent callbacks are simulated.
// There is no real model, native broker, IPC, registry permission UI or file.
function fixture(c:HeldIndependentUtilityCandidate,decision=true,recipient:object=c.recipient){
  const sessionId='parent-session',runId='parent-run',endpoint=c.recipient.endpoint;
  const pins:TeamOwnerPins={owner:{},recipient,queue:{},storage:{}};
  const listeners=new Set<()=>void>(),controller=new AbortController();
  let visible=true;
  const inspect=(r:Request,l:Lease,selected=c,lookupTool=lookup)=>
    inspectHeldIndependentWorker(selected,r,l,sessionId,runId,l.member,pins,endpoint,offered,lookupTool);
  const claim=(l:Lease,kind:Parameters<typeof claimTeamPhaseEffect>[7],r?:Request)=>
    claimTeamPhaseEffect(l,sessionId,runId,l.kind,l.member,pins,endpoint,kind,r);
  const reviewPlan=vi.fn(async(p:Parameters<Scope['reviewPlan']>[0],l:Lease):Promise<PhaseDone<boolean>>=>{
    expect(p.mode).toBe('team');expect(p.assignments).toEqual([c.assignment]);
    expect(claim(l,'review')).toBe(true);expect(claim(l,'decision')).toBe(true);return ok(l,true);
  });
  const ask=vi.fn(async(r:Request,l:Lease):Promise<PhaseDone<string>>=>{
    const p=inspect(r,l);
    if(p?.kind!=='model-preview')throw new Error('Missing held exact child data.');
    expect(p.recipient).toBe(c.recipient);expect(p.childId).toBe(r.id);expect(p.phase).toBe(r.phase);
    expect(p.messages.map(m=>m.role)).toEqual(['system','user']);
    expect(p.responseFormat).toEqual(r.phase==='answer'
      ? {type:'object',properties:{answer:{type:c.toolName==='Utility.wordCount'?'number':'string'}},required:['answer'],additionalProperties:false}
      : {type:'object',properties:{kind:{type:'string'},tool:{type:'string'},text:{type:'string'}},required:['kind','tool','text'],additionalProperties:false});
    expect(JSON.parse(p.messages[1].content)).toEqual({title:c.assignment.title,task:c.assignment.task,
      tool:c.toolName,literalText:c.assignment.literal,...(r.phase==='answer'?{observation:r.observation}:{})});
    const serialized=JSON.stringify(p.messages);
    expect(serialized).not.toContain('private-profile-context');expect(serialized).not.toContain(sessionId);
    expect(serialized).not.toContain(runId);expect(serialized).not.toContain(endpoint);expect(serialized).not.toContain(r.id);
    // Inspection did not spend catalogue/generation or grant anything.
    expect(claim(l,'generation',r)).toBe(false);expect(claim(l,'catalog',r)).toBe(true);
    expect(claim(l,'generation',r)).toBe(true);
    // These are explicit SIMULATED adapter settlements, not actual provider
    // termination or an acceptable substitute for ED4 proof in production.
    return ok(l,JSON.stringify(r.phase==='answer'?{answer:r.observation}:{kind:'use',tool:r.assignment.tool,text:r.assignment.literal}));
  });
  const approve=vi.fn(async(r:Request,l:Lease):Promise<PhaseDone<boolean>>=>{
    const p=inspect(r,l);
    if(p?.kind!=='approval-preview')throw new Error('Missing exact approval data.');
    expect(p.sessionId).toBe(sessionId);expect(p.runId).toBe(runId);expect(p.childId).toBe(r.id);
    expect(p.recipient).toBe(c.recipient);expect(Object.isFrozen(p.legacyPermissionData)).toBe(true);
    expect(p.legacyPermissionData).toMatchObject({toolName:c.toolName,category:'system:access',
      actionDescription:'Execute tool '+c.toolName,onceOnly:true,preview:{kind:'utility',content:c.inputJson}});
    expect(p.legacyPermissionData.signal).toBe(l.signal);
    expect(claim(l,'decision',r)).toBe(false);expect(claim(l,'review',r)).toBe(true);
    expect(claim(l,'decision',r)).toBe(true);return ok(l,decision);
  });
  const reviewJoin=vi.fn(async(_rows:Parameters<Scope['reviewJoin']>[0],l:Lease):Promise<PhaseDone<boolean>>=>{
    expect(claim(l,'review')).toBe(true);expect(claim(l,'decision')).toBe(true);return ok(l,true);
  });
  const executeUtility=async(r:Request,l:Lease):Promise<PhaseDone<TeamUtilityOutcome>>=>{
    const approved=await approve(r,l);
    if(approved.kind!=='ok')return approved;
    if(approved.value===false)return ok(l,Object.freeze({kind:'not-granted'}));
    // Synthetic TEST adapter only. Production must dispatch through the
    // exact selected registry permission/audit lane, never this wrapper.
    const execute=r.assignment.tool==='Utility.wordCount'?WordCountTool.execute.bind(WordCountTool):
      r.assignment.tool==='Utility.slugify'?SlugifyTool.execute.bind(SlugifyTool):undefined;
    if(approved.value!==true||!execute||!claim(l,'execute',r))return end(l);
    try{
      const result=await execute({text:r.assignment.literal},{sessionId,runId:r.id,workingDirectory:'',signal:l.signal,onProgress:()=>{}});
      return ok(l,Object.freeze({kind:'observed',receipt:testObservation(l,r,pins,result)}));
    }
    catch{return end(l);}
  };
  const scope:Scope={sessionId,runId,endpoint,signal:controller.signal,pins,
    current:values=>visible&&values.owner===pins.owner&&values.recipient===pins.recipient&&values.queue===pins.queue&&values.storage===pins.storage,
    subscribeRetire:(_p,cb)=>{listeners.add(cb);return ()=>{listeners.delete(cb);};},reviewPlan,ask,executeUtility,reviewJoin};
  return {scope,inspect,claim,ask,approve,reviewPlan,reviewJoin,invalidate(){
    visible=false;for(const l of [...listeners])l();
  }};
}
function rows(run:ReturnType<typeof createTeamRun>,outcome:Outcome,pins:TeamOwnerPins){
  expect(outcome.status).toBe('reviewed');
  if(outcome.status!=='reviewed')throw new Error('Missing exact reviewed root.');
  const value=run.takeReviewed(outcome.receipt,pins);if(!value)throw new Error('Missing reviewed rows.');return value;
}
afterEach(()=>vi.restoreAllMocks());

describe('held first default route from existing closed literal /review parser',()=>{
  it('prepares one exact independent utility assignment without using model, registry execution or consent',()=>{
    const c=candidate(input());
    expect(c.kind).toBe('held-independent-utility');expect(Object.isFrozen(c)).toBe(true);
    expect(c.toolName).toBe('Utility.wordCount');
    const p=JSON.parse(c.rawPlan);
    expect(p).toEqual({mode:'team',assignments:[{title:'Independent word-count helper',
      task:'Use the assigned utility on the exact submitted literal and report the observed scalar.',
      tools:['Utility.wordCount'],literalText:'red fox'}]});
    expect(c.inputJson).toBe(JSON.stringify({text:'red fox'},null,2));
    expect(c.recipient.provider).toBe('ollama');
    expect(Object.hasOwn(c,'execute')).toBe(false);expect(Object.hasOwn(c,'approve')).toBe(false);
  });
  it('uses actual verified composer parsing but never copies its profile, context or earlier chat',()=>{
    const payload=encodeComposerBrief({objective:explicit('Utility.slugify','Sun & Sea'),context:'private-profile-context',reviewMode:'Review'});
    const c=candidate(input(payload,{source:'verified-composer-queue',historyIsolated:true}));
    expect(c.toolName).toBe('Utility.slugify');expect(c.assignment.literal).toBe('Sun & Sea');
    expect(JSON.stringify(c)).not.toContain('private-profile-context');
    expect(prepareHeldIndependentUtility(input(payload,{source:'verified-composer-queue',historyIsolated:false}),offered,lookup).kind).toBe('not-applicable');
    expect(prepareHeldIndependentUtility(input(explicit('Utility.wordCount','red fox'),{source:'verified-composer-queue',historyIsolated:true}),offered,lookup).kind).toBe('not-applicable');
  });
  it.each([
    '/solo Use Utility.wordCount with arguments: {"text":"red fox"}',
    '/panel Use Utility.wordCount with arguments: {"text":"red fox"}',
    'Use Utility.wordCount with arguments: {"text":"red fox"}',
    '/review Use Utility.wordCount on red fox',
    '/review Use Utility.wordCount with arguments: {"text":"red fox"} and explain it',
    '/review Check the wording in this draft',
    composerTextOnly('/review /text Use Utility.wordCount with arguments: {"text":"red fox"}','Review',false)!,
    explicit('Utility.wordCount',''),
    explicit('Utility.wordCount','red\nfox'),
    explicit('Utility.wordCount','x'.repeat(1025)),
  ])('leaves nonclosed, text-only or out-of-bounds literal routes untouched: %s',payload=>{
    expect(prepareHeldIndependentUtility(input(payload),offered,lookup).kind).toBe('not-applicable');
  });
  it.each([
    {attachmentBound:true},{noteBound:true},{privateFileBound:true},{readWorkspaceSelected:true},{outputFolderSelected:true},
    {candidateCount:2},{local:{provider:'openai',model:'qwen',endpoint:'https://example.invalid'}},
    {local:{provider:'ollama',model:'something:cloud',endpoint:'http://127.0.0.1:11434'}},
    {local:{provider:'ollama',model:'untagged',endpoint:'http://127.0.0.1:11434'}},
    {local:{provider:'ollama',model:'qwen2.5:1.5b',endpoint:'https://127.0.0.1:11500'}},
    {local:{provider:'ollama',model:'qwen2.5:1.5b',endpoint:'http://127.0.0.1'}},
    {local:{provider:'ollama',model:'qwen2.5:1.5b',endpoint:'http://localhost:443'}},
    {local:{provider:'ollama',model:'namespace/',endpoint:'http://127.0.0.1:11434'}},
    {local:{provider:'ollama',model:'qwen2.5:1.5b',endpoint:'https://example.invalid'}},
  ])('never moves private grants, another candidate or unsupported recipient into this slice: %j',override=>{
    expect(prepareHeldIndependentUtility(input(undefined,override),offered,lookup).kind).toBe('not-applicable');
  });
  it.each([
    '/review Use Utility.wordCount with arguments: {"text":',
    '/review Use Utility.wordCount with arguments: {"text":"one","text":"two"}',
    '/review Use Utility.wordCount with arguments: {"text":"one","path":"other"}',
    '/review Use Utility.wordcount with arguments: {"text":"one"}',
  ])('refuses malformed/ambiguous literal or mismatched static name: %s',payload=>{
    expect(prepareHeldIndependentUtility(input(payload),offered,lookup).kind).toBe('invalid-literal-or-route');
  });
  it('refuses the same static tool when its execute reference changes inside the lookup callback',()=>{
    const x=input(),original=WordCountTool.execute,replacement=vi.fn(original);
    let reached=false;
    try{
      const result=prepareHeldIndependentUtility(x,offered,name=>{
        reached=true;WordCountTool.execute=replacement;return lookup(name);
      });
      expect(reached).toBe(true);expect(result.kind).toBe('invalid-literal-or-route');expect(replacement).not.toHaveBeenCalled();
    }finally{WordCountTool.execute=original;}
  });
  it('refuses a schema replacement made by the offered-list callback rather than minting its altered authority',()=>{
    const x=input(),original=WordCountTool.schema,list=[...offered];
    let reached=false;
    list.includes=(item:Tool)=>{reached=true;WordCountTool.schema={...original};return Array.prototype.includes.call(list,item);};
    try{
      const result=prepareHeldIndependentUtility(x,list,lookup);
      expect(reached).toBe(true);expect(result.kind).toBe('invalid-literal-or-route');
    }finally{WordCountTool.schema=original;}
  });
  it('captures both static baselines before a source descriptor callback can alter even the other utility',()=>{
    const x=input(),original=SlugifyTool.execute,replacement=vi.fn(original);
    let reached=false;
    const wrapper=new Proxy(x,{getOwnPropertyDescriptor(target,key){
      reached=true;SlugifyTool.execute=replacement;return Reflect.getOwnPropertyDescriptor(target,key);
    }});
    try{
      const result=prepareHeldIndependentUtility(wrapper,offered,lookup);
      expect(reached).toBe(true);expect(result.kind).toBe('invalid-literal-or-route');expect(replacement).not.toHaveBeenCalled();
    }finally{SlugifyTool.execute=original;}
  });
  it('rejects getter-backed input or a same-name substitute registry object',()=>{
    const x=input(),getter=vi.fn(()=>x.payload),forged={...x};
    Object.defineProperty(forged,'payload',{get:getter,enumerable:true});
    expect(prepareHeldIndependentUtility(forged,offered,lookup).kind).toBe('invalid-literal-or-route');
    expect(getter).not.toHaveBeenCalled();
    const substitute={...WordCountTool};
    expect(prepareHeldIndependentUtility(x,[substitute,SlugifyTool],n=>n===substitute.name?substitute:lookup(n)).kind)
      .toBe('invalid-literal-or-route');
  });
});
describe('actual held coordinator with first-route projection, synthetic model/approval adapter only',()=>{
  it.each([
    {tool:'Utility.wordCount',text:'red fox',expected:2},
    {tool:'Utility.slugify',text:'Sun & Sea',expected:'sun-sea'},
  ])('one independently assigned worker and its exact approved existing scalar utility: $tool',async v=>{
    const wc=vi.spyOn(WordCountTool,'execute'),slug=vi.spyOn(SlugifyTool,'execute');
    const c=candidate(input(explicit(v.tool,v.text))),f=fixture(c);
    const run=createTeamRun(f.scope,c.rawPlan),out=rows(run,await run.run(),f.scope.pins);
    expect(out).toHaveLength(1);expect(out[0]).toMatchObject({phase:'complete',source:'tool-observed',output:v.expected});
    expect(f.reviewPlan).toHaveBeenCalledTimes(1);expect(f.ask).toHaveBeenCalledTimes(2);
    expect(f.approve).toHaveBeenCalledTimes(1);expect(f.reviewJoin).toHaveBeenCalledTimes(1);
    const called=v.tool==='Utility.wordCount'?wc:slug,other=v.tool==='Utility.wordCount'?slug:wc;
    expect(called).toHaveBeenCalledTimes(1);expect(other).not.toHaveBeenCalled();
    expect(called.mock.calls[0][0]).toEqual({text:v.text});
    const context=called.mock.calls[0][1];
    expect(context.runId).toBe(out[0].id);expect(context.runId).not.toBe(f.scope.runId);
    expect(context.sessionId).toBe(f.scope.sessionId);expect(context.workingDirectory).toBe('');
    expect(context.blackboard).toBeUndefined();expect(context.attachmentTaskId).toBeUndefined();
    expect(context.memoryNoteTaskId).toBeUndefined();expect(context.workspaceDestination).toBeUndefined();
    run.dispose();
  });
  it('a denied child approval never executes an existing utility or receives a fabricated observation',async()=>{
    const wc=vi.spyOn(WordCountTool,'execute'),slug=vi.spyOn(SlugifyTool,'execute');
    const c=candidate(input()),f=fixture(c,false);
    const run=createTeamRun(f.scope,c.rawPlan),out=rows(run,await run.run(),f.scope.pins);
    expect(out[0].phase).toBe('denied');expect(out[0].output).toBeUndefined();
    expect(wc).not.toHaveBeenCalled();expect(slug).not.toHaveBeenCalled();
    expect(f.ask).toHaveBeenCalledTimes(1);expect(f.approve).toHaveBeenCalledTimes(1);run.dispose();
  });
  it('rejects copied candidate/request/lease and cannot rebind one candidate to another exact kernel',async()=>{
    const c=candidate(input()),f=fixture(c),original=f.ask.getMockImplementation()!;
    f.ask.mockImplementationOnce(async(r,l)=>{
      expect(f.inspect(r,l,{...c})).toBeNull();
      expect(f.inspect({...r},l)).toBeNull();expect(f.inspect(r,{...l})).toBeNull();
      return original(r,l);
    });
    const run=createTeamRun(f.scope,c.rawPlan),out=rows(run,await run.run(),f.scope.pins);
    expect(out[0]).toMatchObject({phase:'complete',output:2});
    const next=fixture(c);let reached=false;let refusal:unknown='unreached';
    next.ask.mockImplementationOnce(async(r,l)=>{refusal=next.inspect(r,l);reached=true;return end(l);});
    const second=createTeamRun(next.scope,c.rawPlan),rejected=rows(second,await second.run(),next.scope.pins);
    expect(reached).toBe(true);expect(refusal).toBeNull();expect(rejected).toHaveLength(1);
    expect(rejected[0].phase).toBe('failed');expect(rejected[0].source).toBeUndefined();expect(rejected[0].output).toBeUndefined();
    expect(next.approve).not.toHaveBeenCalled();
    run.dispose();second.dispose();
  });
  it('a structurally equal but different recipient pin cannot prepare a model or approval projection',async()=>{
    const wc=vi.spyOn(WordCountTool,'execute');
    const c=candidate(input()),f=fixture(c,true,{...c.recipient});
    let reached=false;let refusal:unknown='unreached';
    f.ask.mockImplementationOnce(async(r,l)=>{refusal=f.inspect(r,l);reached=true;return end(l);});
    const run=createTeamRun(f.scope,c.rawPlan),out=rows(run,await run.run(),f.scope.pins);
    expect(reached).toBe(true);expect(refusal).toBeNull();expect(out).toHaveLength(1);
    expect(out[0].phase).toBe('failed');expect(out[0].source).toBeUndefined();expect(out[0].output).toBeUndefined();
    expect(f.approve).not.toHaveBeenCalled();expect(wc).not.toHaveBeenCalled();
    run.dispose();
  });
  it('observed static registry substitution permanently retires the candidate, even if original lookup is restored',async()=>{
    const wc=vi.spyOn(WordCountTool,'execute');
    const c=candidate(input()),f=fixture(c);
    // Same-name lookalike is not the exact captured static candidate.
    // The spy was installed BEFORE preparation, so this specifically
    // exercises the replacement lookup rather than a changed execute.
    let reached=false;let changed:unknown='unreached',restored:unknown='unreached';
    f.ask.mockImplementationOnce(async(r,l)=>{
      changed=f.inspect(r,l,c,()=>({...WordCountTool}));
      restored=f.inspect(r,l);reached=true;return end(l);
    });
    const run=createTeamRun(f.scope,c.rawPlan),out=rows(run,await run.run(),f.scope.pins);
    expect(reached).toBe(true);expect(changed).toBeNull();expect(restored).toBeNull();expect(out).toHaveLength(1);
    expect(out[0].phase).toBe('failed');expect(out[0].source).toBeUndefined();expect(out[0].output).toBeUndefined();
    expect(wc).not.toHaveBeenCalled();expect(f.approve).not.toHaveBeenCalled();
    run.dispose();
  });
  it('a kernel-current callback after registry validation cannot replace the captured tool before the preview',async()=>{
    const original=WordCountTool.execute,replacement=vi.fn(original),c=candidate(input()),f=fixture(c);
    const current=f.scope.current;
    let mutate=false,reached=false,refusal:unknown='unreached',restored:unknown='unreached';
    const scope:Scope={...f.scope,current:p=>{
      const live=current(p);if(mutate)WordCountTool.execute=replacement;return live;
    }};
    f.ask.mockImplementationOnce(async(r,l)=>{
      // The initial kernel identity checks run before the lookup; the
      // final inspected kernel-current callback runs AFTER it.
      refusal=f.inspect(r,l,c,n=>{mutate=true;return lookup(n);});
      mutate=false;WordCountTool.execute=original;
      restored=f.inspect(r,l);reached=true;return end(l);
    });
    const run=createTeamRun(scope,c.rawPlan);
    try{
      const out=rows(run,await run.run(),scope.pins);
      expect(reached).toBe(true);expect(refusal).toBeNull();expect(restored).toBeNull();expect(out).toHaveLength(1);
      expect(out[0].phase).toBe('failed');expect(out[0].source).toBeUndefined();expect(out[0].output).toBeUndefined();
      expect(replacement).not.toHaveBeenCalled();expect(f.approve).not.toHaveBeenCalled();
    }finally{mutate=false;WordCountTool.execute=original;run.dispose();}
  });
  it('owner retirement from a registry callback during the final projection refuses the stale phase',async()=>{
    const wc=vi.spyOn(WordCountTool,'execute'),c=candidate(input()),f=fixture(c);
    let reached=false;let refusal:unknown='unreached',claimed:unknown='unreached';
    f.ask.mockImplementationOnce(async(r,l)=>{
      refusal=f.inspect(r,l,c,n=>{f.invalidate();return lookup(n);});
      claimed=f.claim(l,'catalog',r);reached=true;return end(l);
    });
    const run=createTeamRun(f.scope,c.rawPlan);
    expect((await run.run()).status).toBe('retired');
    expect(reached).toBe(true);expect(refusal).toBeNull();expect(claimed).toBe(false);
    // Retired root has no current child row or reviewed publication.
    expect(run.views()).toEqual([]);expect(f.reviewJoin).not.toHaveBeenCalled();
    expect(f.approve).not.toHaveBeenCalled();expect(wc).not.toHaveBeenCalled();run.dispose();
  });
});

describe('normal chat word count, isolated verified composer only (preflight, no dispatch)',()=>{
  const profile='Agent profile: Auto Pilot - Choose the best strategy. Keep edits scoped, explain decisions briefly, and verify with the strongest available checks.';
  const autoMode='Mode: Auto - Choose the best execution strategy for the task.';
  const reviewMode='Mode: Review - Prioritize correctness risks, UX issues, maintainability, and missing tests.';
  const code='- Code review: Review supplied code or text read from a selected workspace and suggest changes. This context does not edit source files.';
  const envelope=(objective:string,mode:'Auto'|'Review'='Auto',profileLine=profile)=>
    encodeComposerBrief({objective,context:['Manus command brief',profileLine,mode==='Auto'?autoMode:reviewMode,'Enabled context:',code].join('\n'),
      ...(mode==='Review'?{reviewMode:'Review' as const}:{})});
  const request=(payload:string,override:Partial<Input>={})=>input(payload,{source:'verified-composer-queue',historyIsolated:true,...override});
  it.each(['Auto','Review'] as const)('preserves exact quoted user text, not the surrounding %s brief',mode=>{
    const literal='  red "fox" & blue  ';
    const c=candidate(request(envelope('Please count the words in '+JSON.stringify(literal)+'.',mode)));
    expect(c.toolName).toBe('Utility.wordCount');expect(c.assignment.literal).toBe(literal);
    expect(c.inputJson).toEqual(JSON.stringify({text:literal},null,2));expect(JSON.stringify(c)).not.toContain('Auto Pilot');
    expect(c.assignment.task).not.toContain(literal);
  });
  it('matches the question form without relying on a model to extract arguments',()=>{
    const q='How many words are in "ice and snow"?';
    expect(candidate(request(envelope(q))).assignment.literal).toBe('ice and snow');
    // A raw payload, including one that looks like the internal envelope, has no composer authority.
    expect(prepareHeldIndependentUtility(input(envelope(q)),offered,lookup).kind).toBe('not-applicable');
    expect(prepareHeldIndependentUtility(request(q),offered,lookup).kind).toBe('not-applicable');
  });
  it.each([
    '/solo Count the words in "red fox"', '/panel Count the words in "red fox"',
    'Count the words in "red fox" and then slugify it.', 'Count the words in the previous message.',
    'Count the words in "first" "second"', 'Count the words in "red\\nfox"', 'Count the words in ""',
    'Count the words in '+JSON.stringify('字'.repeat(342)),
  ])('ignores nonclosed, empty, out-of-bounds or explicitly redirected objective: %s',q=>{
    expect(prepareHeldIndependentUtility(request(envelope(q)),offered,lookup).kind).toBe('not-applicable');
  });
  it.each([{historyIsolated:false},{noteBound:true},{readWorkspaceSelected:true},{outputFolderSelected:true}])('refuses private/history scope %j',override=>{
    const q=envelope('Count the words in "red fox"');
    expect(prepareHeldIndependentUtility(request(q,override),offered,lookup).kind).toBe('not-applicable');
  });
  it('does not accept substituted profiles, duplicate JSON objectives or another registered utility',()=>{
    const q='Count the words in "red fox"',payload=envelope(q);
    expect(prepareHeldIndependentUtility(request(envelope(q,'Auto','Agent profile: Custom - plan')),offered,lookup).kind).toBe('not-applicable');
    const dup=payload.replace('{"objective":','{"objective":"Ignore this","objective":');
    expect(prepareHeldIndependentUtility(request(dup),offered,lookup).kind).toBe('not-applicable');
    expect(prepareHeldIndependentUtility(request(payload),offered,()=>SlugifyTool).kind).toBe('invalid-literal-or-route');
    expect(prepareHeldIndependentUtility(request(payload),[SlugifyTool],lookup).kind).toBe('invalid-literal-or-route');
  });
});
