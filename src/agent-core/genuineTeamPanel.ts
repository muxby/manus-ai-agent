// A read-only projection of a genuinely bound composer root, never an
// inference from chat text, history, a model report, or a reviewer name.
// This factory is not chosen by default chat while native admission and
// exact provider termination are unavailable.
import type {HeldAssignedRoot} from './heldAssignedRoot';
import type {createTeamRun,TeamMember} from './genuineTeamRuntime';
import type {RunScope} from './runScope';
import type {OwnedRunLifetime,OwnedRunnerController} from './ownedRunStop';

type Adapters=Pick<Parameters<typeof createTeamRun>[0],'ask'|'executeUtility'|'reviewPlan'|'reviewJoin'>;
type Run=ReturnType<typeof createTeamRun>;
type Phase=ReturnType<Run['views']>[number]['phase'];
export type AssignedPanelRow=Readonly<{id:string;label:string;status:string;mayRequestStop:boolean}>;
export type AssignedPanelSnapshot=Readonly<{rows:readonly AssignedPanelRow[]}>;
export const emptyAssignedPanel:AssignedPanelSnapshot=Object.freeze({rows:Object.freeze([])});
type Entry={snapshot:AssignedPanelSnapshot};
const entries=new Map<string,Entry>();
const listeners=new Set<()=>void>();
const used=new WeakSet<HeldAssignedRoot>();
const stopRequests=new WeakMap<AssignedPanelRow,()=>boolean>();
function publish(){for(const fn of [...listeners])try{fn();}catch{/* view failures do not control work */}}
export function subscribeAssignedPanel(listener:()=>void):()=>void{
  listeners.add(listener);return ()=>{listeners.delete(listener);};
}
export function assignedPanelSnapshot(sessionId:string|null):AssignedPanelSnapshot{
  return (sessionId&&entries.get(sessionId)?.snapshot)||emptyAssignedPanel;
}
// No child ID/string selector, privileges, workspace contents or execution
// commands are accepted. A stale render cannot stop a replacement worker.
export function requestAssignedPanelStop(row:AssignedPanelRow):boolean{
  return stopRequests.get(row)?.()===true;
}
const labels:Readonly<Record<Phase,string>>=Object.freeze({
  planned:'Queued',asking:'Preparing proposal',approval:'Waiting for approval',executing:'Running approved utility',
  observed:'Checking result',complete:'Result received',denied:'Permission denied',stopped:'Stop requested',failed:'Failed',
});
const terminal=(phase:Phase)=>phase==='complete'||phase==='denied'||phase==='stopped'||phase==='failed';

export async function createVisibleHeldTeamRun(route:HeldAssignedRoot,scope:RunScope,signal:AbortSignal,
  lifetime:OwnedRunLifetime,runner:OwnedRunnerController,adapters:Adapters):Promise<Run|null>{
  // Reading an empty dashboard must not initialize the permission registry,
  // load a model, or import the actual runner at app startup.
  const [{heldAssignedRootCurrent},{createTeamRun}]=await Promise.all([import('./heldAssignedRoot'),import('./genuineTeamRuntime')]);
  // Production composition must supply these callbacks only after its native
  // child/model gate is ready. A visible title, ID or row is not that proof.
  if(!heldAssignedRootCurrent(route,scope,signal,lifetime,runner)||used.has(route)||entries.has(scope.sessionId))return null;
  used.add(route);
  const owner=Object.freeze({...scope});
  const live=()=>heldAssignedRootCurrent(route,owner,signal,lifetime,runner);
  const {ask,executeUtility,reviewPlan,reviewJoin}=adapters;
  let run:Run;
  try{
    run=createTeamRun({sessionId:owner.sessionId,runId:owner.runId,endpoint:route.candidate.recipient.endpoint,
      signal,pins:route.pins,current:p=>p.owner===route.pins.owner&&p.recipient===route.pins.recipient&&
        p.queue===route.pins.queue&&p.storage===route.pins.storage&&live(),
      subscribeRetire:route.subscribeRetire,ask,executeUtility,reviewPlan,reviewJoin},route.candidate.rawPlan);
  }catch{return null;}
  if(!live()){run.dispose();return null;}
  const entry:Entry={snapshot:emptyAssignedPanel};entries.set(owner.sessionId,entry);
  let closed=false,offRoot=()=>{},offRun=()=>{};
  function close(){
    if(closed)return;closed=true;offRoot();offRun();
    if(entries.get(owner.sessionId)===entry){entries.delete(owner.sessionId);publish();}
  }
  function refresh(){
    if(closed)return;
    if(entries.get(owner.sessionId)!==entry||!live()){close();return;}
    const views=run.views();
    if(!live()||closed){close();return;}
    const rows=views.map(v=>{
      // The first real route has one fixed local utility. Do not display
      // task/literal/observed value, model-supplied title, or previous chat.
      const row:AssignedPanelRow=Object.freeze({id:v.id,label:route.candidate.toolName==='Utility.wordCount'?'Word count':'Slug helper',
        status:labels[v.phase],mayRequestStop:!terminal(v.phase)});
      if(row.mayRequestStop){
        const member:TeamMember=v.member;
        stopRequests.set(row,()=>{
          if(closed||entries.get(owner.sessionId)!==entry||!entry.snapshot.rows.includes(row)||!live())return false;
          const actual=run.views().find(x=>x.member===member);
          if(!actual||terminal(actual.phase)||!live())return false;
          run.stopChild(member);refresh();
          // Report application request only; the native broker alone can
          // confirm that an owned provider job has actually terminated.
          return run.views().some(x=>x.member===member&&x.phase==='stopped');
        });
      }
      return row;
    });
    const before=entry.snapshot.rows;
    if(rows.length===before.length&&rows.every((r,i)=>r.id===before[i].id&&r.status===before[i].status))return;
    entry.snapshot=rows.length?Object.freeze({rows:Object.freeze(rows)}):emptyAssignedPanel;publish();
  }
  offRun=run.subscribe(refresh);
  offRoot=route.subscribeRetire(route.pins,close);
  if(closed){offRoot();run.dispose();return null;}
  refresh();
  if(closed){run.dispose();return null;}
  return Object.freeze({...run,dispose(){close();run.dispose();}});
}
