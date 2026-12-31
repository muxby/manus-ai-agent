import {expect,it,vi} from 'vitest';
import {createTeamRun,claimTeamPhaseEffect,isTeamPhaseCurrent,
  type TeamKernelRoot,type TeamWorkerRequest as Request,type TeamWorkerLease as Lease,
  type TeamOwnerPins,type PhaseDone,type TeamUtilityOutcome} from '../../src/agent-core/genuineTeamRuntime';
import {prepareHeldIndependentUtility,inspectHeldNativeProposalCorrelation,type HeldIndependentUtilityCandidate} from '../../src/agent-core/genuineTeamDefaultRoute';
import {inspectHeldSelectedNativeProposalCorrelation} from '../../src/agent-core/heldAssignedRoot';
import {WordCountTool,SlugifyTool} from '../../src/tools/utilities';

// Data/identity tests against actual held kernel + existing static tools.
// Local plan decisions and ended model adapters are test-only. No actual
// native root/consent/receipt, registry action, HTTP or publication occurs.
const offered=[WordCountTool,SlugifyTool],lookup=(name:string)=>offered.find(t=>t.name===name);
const ok=<T>(l:Lease,value:T):PhaseDone<T>=>({kind:'ok',receipt:l.receipt,value});
const end=(l:Lease):PhaseDone<never>=>({kind:'ended',receipt:l.receipt});
type Scope=Parameters<typeof createTeamRun>[0];
let port=29630;
function fixture(tool:'Utility.wordCount'|'Utility.slugify'='Utility.wordCount',text='red fox'){
  const sessionId='hint-session',runId='hint-run-'+ ++port,endpoint='http://127.0.0.1:'+port;
  const made=prepareHeldIndependentUtility({payload:'/review Use '+tool+' with arguments: '+JSON.stringify({text}),
    source:'direct',historyIsolated:false,attachmentBound:false,noteBound:false,privateFileBound:false,
    readWorkspaceSelected:false,outputFolderSelected:false,local:{provider:'ollama',model:'qwen2.5:1.5b',endpoint},candidateCount:1},offered,lookup);
  if(made.kind!=='held-candidate')throw Error('Synthetic candidate refused');
  const candidate=made.candidate,pins:TeamOwnerPins={owner:{},recipient:candidate.recipient,queue:{},storage:{}},ac=new AbortController();
  const listeners=new Set<()=>void>();let visible=true,kernel:TeamKernelRoot|null=null,run:ReturnType<typeof createTeamRun>;
  const claim=(l:Lease,e:Parameters<typeof claimTeamPhaseEffect>[7],r?:Request)=>claimTeamPhaseEffect(l,sessionId,runId,l.kind,l.member,pins,endpoint,e,r);
  const project=(r:Request,l:Lease,options:Partial<{root:TeamKernelRoot;candidate:HeldIndependentUtilityCandidate;pins:TeamOwnerPins;
    current:()=>boolean;lookup:typeof lookup;runId:string;member:Lease['member']}>={})=>{
    if(!kernel)throw Error('Missing synthetic kernel identity');
    return inspectHeldNativeProposalCorrelation(options.candidate??candidate,r,l,sessionId,options.runId??runId,
      'member' in options?options.member!:l.member,options.pins??pins,endpoint,offered,options.lookup??lookup,options.root??kernel,options.current??(()=>visible));
  };
  const base:Scope={sessionId,runId,endpoint,pins,signal:ac.signal,current:()=>visible,subscribeRetire:(_p,cb)=>{listeners.add(cb);return()=>listeners.delete(cb);},
    reviewPlan:async(p,l)=>{
      const id=run.reviewIdentity('plan',p,l);if(!id)throw Error('Missing actual local plan identity');
      kernel=id.root;expect(claim(l,'review')&&claim(l,'decision')).toBe(true);return ok(l,true);
    },ask:async(_r,l)=>end(l),executeUtility:async(_r,l)=>ok<TeamUtilityOutcome>(l,{kind:'not-granted'}),
    reviewJoin:async(_rows,l)=>{expect(claim(l,'review')&&claim(l,'decision')).toBe(true);return ok(l,false);}
  };
  return {base,candidate,pins,sessionId,runId,endpoint,claim,project,make(overrides:Partial<Scope>){run=createTeamRun({...base,...overrides},candidate.rawPlan);return run;},
    retire(){visible=false;for(const cb of [...listeners])cb();},restore(){visible=true;}};
}

it.each(['Utility.wordCount','Utility.slugify'] as const)('exports only bounded original %s proposal correlation, before any local claim',async tool=>{
  const text='Red fox & sea',f=fixture(tool,text);let examined=false;
  const run=f.make({ask:async(r,l)=>{
    examined=true;
    const hint=f.project(r,l);
    expect(hint).toEqual({kind:'held-native-proposal-correlation',purpose:'agent-assigned-utility',phase:'propose',
      correlation:{sessionId:f.sessionId,runId:f.runId,childId:r.id},assignment:{tool,literal:text}});
    expect(Object.isFrozen(hint)&&Object.isFrozen(hint?.correlation)&&Object.isFrozen(hint?.assignment)).toBe(true);
    expect(JSON.stringify(hint)).not.toContain(f.endpoint);expect(JSON.stringify(hint)).not.toContain('qwen');
    for(const key of ['messages','responseFormat','observation','recipient','provider','model','endpoint','receipt','lease','execute','approve','nativeMember'])
      expect(hint).not.toHaveProperty(key);
    expect(f.project(r,l,{root:{} as TeamKernelRoot})).toBeNull();
    expect(f.project(r,l,{pins:{...f.pins,owner:{}}})).toBeNull();
    expect(f.project(r,l,{runId:'replacement'})).toBeNull();
    expect(f.project(r,l,{member:{} as NonNullable<Lease['member']>})).toBeNull();
    expect(f.project(r,l,{candidate:{...f.candidate}})).toBeNull();
    expect(f.project({...r,assignment:{...r.assignment,literal:'changed literal'}},l)).toBeNull();
    expect(f.project(r,{...l})).toBeNull();
    expect(f.project(r,l)).toEqual(hint);
    // Local bookkeeping only, no actual catalogue/send. Native data cannot
    // be produced after using the old held path's first effect claim.
    expect(f.claim(l,'catalog',r)).toBe(true);expect(f.project(r,l)).toBeNull();
    return end(l);
  }});
  try{expect(await run.run()).toEqual({status:'withheld'});expect(examined).toBe(true);}finally{run.dispose();}
});

it('source retirement/ABA and last source callback changing the genuine static wrapper fail closed',async()=>{
  const f=fixture(),original=WordCountTool.execute,replacement=vi.fn(original);let examined=false;
  const run=f.make({ask:async(r,l)=>{
    examined=true;
    const changed=f.project(r,l,{current:()=>{WordCountTool.execute=replacement;return true;}});
    expect(changed).toBeNull();WordCountTool.execute=original;
    expect(f.project(r,l)).toBeNull();expect(replacement).not.toHaveBeenCalled();
    f.retire();f.restore();expect(f.project(r,l)).toBeNull();
    return end(l);
  }});
  try{expect((await run.run()).status).toBe('retired');expect(examined).toBe(true);}
  finally{WordCountTool.execute=original;run.dispose();}
});

it('cannot create a proposal hint from a returned settlement even if consume-only local current is true',async()=>{
  const f=fixture();let checked=false;
  const run=f.make({ask:async(r,l)=>{
    expect(f.project(r,l)).not.toBeNull();
    const ended=end(l);
    return new Proxy(ended,{getPrototypeOf(target){
      if(!checked){checked=true;
        expect(isTeamPhaseCurrent(l,f.sessionId,f.runId,l.kind,l.member,f.pins,f.endpoint)).toBe(true);
        expect(f.project(r,l)).toBeNull();
      }
      return Reflect.getPrototypeOf(target);
    }});
  }});
  try{expect(await run.run()).toEqual({status:'withheld'});expect(checked).toBe(true);}finally{run.dispose();}
});

it('an actual held approval-phase lease has no native proposal projection',async()=>{
  const f=fixture();let approvalChecked=false;
  const run=f.make({ask:async(r,l)=>{
    expect(r.phase).toBe('propose');expect(f.claim(l,'catalog',r)&&f.claim(l,'generation',r)).toBe(true);
    // Synthetic known model response only, no native transport or tool.
    return ok(l,JSON.stringify({kind:'use',tool:r.assignment.tool,text:r.assignment.literal}));
  },executeUtility:async(r,l)=>{
    approvalChecked=true;expect(l.kind).toBe('approval');expect(f.project(r,l)).toBeNull();
    return ok<TeamUtilityOutcome>(l,{kind:'not-granted'});
  }});
  try{expect(await run.run()).toEqual({status:'withheld'});expect(approvalChecked).toBe(true);}finally{run.dispose();}
});

it('a shaped selected-root object is not a source and is refused before reading its candidate',()=>{
  const getter=vi.fn(()=>{throw Error('forged candidate must not be read');});
  const forged=Object.defineProperty({},'candidate',{get:getter});
  expect(inspectHeldSelectedNativeProposalCorrelation(forged as never,{sessionId:'s',runId:'r'},
    new AbortController().signal,{} as never,{} as never,{} as never,{} as never,{} as never)).toBeNull();
  expect(getter).not.toHaveBeenCalled();
});
