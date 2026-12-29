import { composerDrafts,type ComposerDraftScope } from './composerDrafts';
import { outputSessionOwner,useAgentStore } from '../store/useAgentStore';
import { useSettingsStore } from '../store/useSettingsStore';

export type OutputReviewOwner=Readonly<{sessionId:string;scope:ComposerDraftScope;epoch:object;
  model:ReturnType<typeof useSettingsStore.getState>['modelConfig'];access:ReturnType<typeof useSettingsStore.getState>['providerAccessPoints'];
  provider:string;modelName:string;baseUrl:string|undefined;accessPoint:string|undefined}>;

// Logical lifetime, not a persisted ID alone. Normal status/title edits
// preserve the owner's token. Identity checks do not read raw review DOM.
export function outputReviewOwnerCurrent(owner:OutputReviewOwner):boolean{
  try{
    const state=useAgentStore.getState(),prefs=useSettingsStore.getState();
    return state.view==='workspace'&&state.currentSessionId===owner.sessionId&&
      outputSessionOwner(state.sessions,owner.sessionId)===owner.epoch&&owner.scope.owner===owner.sessionId&&composerDrafts.isCurrent(owner.scope)&&
      prefs.modelConfig===owner.model&&prefs.providerAccessPoints===owner.access&&owner.model.provider===owner.provider&&
      owner.model.model===owner.modelName&&owner.model.baseUrl===owner.baseUrl&&owner.access[owner.provider]===owner.accessPoint&&
      useAgentStore.getState()===state&&useSettingsStore.getState()===prefs&&composerDrafts.getScope()===owner.scope;
  }catch{return false;}
}
export function captureOutputReviewOwner(sessionId:string,expectedEpoch?:object):OutputReviewOwner|undefined{
  try{
    const scope=composerDrafts.getScope(),state=useAgentStore.getState(),prefs=useSettingsStore.getState();
    const epoch=outputSessionOwner(state.sessions,sessionId),model=prefs.modelConfig,access=prefs.providerAccessPoints;
    if(!epoch||expectedEpoch!==undefined&&epoch!==expectedEpoch)return;
    const owner=Object.freeze({sessionId,scope,epoch,model,access,provider:model.provider,modelName:model.model,
      baseUrl:model.baseUrl,accessPoint:access[model.provider]});
    return outputReviewOwnerCurrent(owner)?owner:undefined;
  }catch{return;}
}

/** One output approval through its renderer-side native IPC dispatch. The
 * native RunGate, selected output ID and native Yes remain the write gate;
 * this lease neither grants nor attempts to undo a native commit. */
export function captureOutputApprovalLifetime(sessionId:string,epoch:object){
  const owner=captureOutputReviewOwner(sessionId,epoch);
  if(!owner)return;
  const doc=typeof document!=='undefined'?document:undefined,win=typeof window!=='undefined'?window:undefined;
  let retired=false;
  const current=()=>!retired&&(!doc||!doc.hidden&&doc.visibilityState==='visible')&&outputReviewOwnerCurrent(owner)&&!retired;
  if(!current())return;
  const retire=()=>{retired=true;};
  const check=()=>{if(!current())retire();};
  const offOwner=useAgentStore.subscribe((next,previous)=>{
    try{
      if(next.view!=='workspace'||previous.view!=='workspace'||next.currentSessionId!==sessionId||previous.currentSessionId!==sessionId||
        outputSessionOwner(next.sessions,sessionId)!==epoch||outputSessionOwner(previous.sessions,sessionId)!==epoch)retire();
      else check();
    }catch{retire();}
  });
  const offDraft=composerDrafts.subscribe(check);
  const offSettings=useSettingsStore.subscribe((next,previous)=>{
    if(next.modelConfig!==previous.modelConfig||next.providerAccessPoints!==previous.providerAccessPoints)retire();
    else check();
  });
  doc?.addEventListener('visibilitychange',check);win?.addEventListener('pagehide',retire);
  const dispose=()=>{
    retire();offOwner();offDraft();offSettings();
    doc?.removeEventListener('visibilitychange',check);win?.removeEventListener('pagehide',retire);
  };
  if(!current()){dispose();return;}
  return Object.freeze({current,dispose});
}
