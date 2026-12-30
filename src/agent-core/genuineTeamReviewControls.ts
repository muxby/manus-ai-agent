import {fileControlExposed} from '../lib/permissionControlExposure';

export type ReviewView=Readonly<{title:string;action:string;recipient:string;details:string;allow:string;layout?:'pair'}>;
export type ReviewControls=Readonly<{dialog:HTMLDialogElement;heading:HTMLElement;action:HTMLElement;
  recipient:HTMLElement;field:HTMLTextAreaElement;button:HTMLButtonElement}>;
export function sameReviewControls(a:ReviewControls,b:ReviewControls):boolean{
  return a.dialog===b.dialog&&a.heading===b.heading&&a.action===b.action&&a.recipient===b.recipient&&a.field===b.field&&a.button===b.button;
}
// No permission lives here. Verify the current, actively propagating native
// click and the exact visible content in the single top-layer dialog.
export function reviewClickExposed(view:ReviewView,c:ReviewControls,event:Event,listener:Node,phase:'capture'|'bubble'):boolean{
  try{
    const {dialog,heading,action,recipient,field,button}=c;
    if(!(event instanceof Event)||event.type!=='click'||event.isTrusted!==true||event.currentTarget!==listener||
      !listener.isConnected||!listener.contains(button)||event.target!==button||
      (phase==='capture'?event.eventPhase!==Event.CAPTURING_PHASE&&event.eventPhase!==Event.AT_TARGET:
        event.eventPhase!==Event.BUBBLING_PHASE&&event.eventPhase!==Event.AT_TARGET)||
      !(dialog instanceof HTMLDialogElement)||!(button instanceof HTMLButtonElement)||!(field instanceof HTMLTextAreaElement)||
      button.disabled||field.disabled||!field.readOnly||!dialog.open||!dialog.matches(':modal'))return false;
    const footer=button.parentElement,decline=footer?.firstElementChild;
    if(dialog.children.length!==5||dialog.children[0]!==heading||dialog.children[1]!==action||
      dialog.children[2]!==recipient||dialog.children[3]!==field||dialog.children[4]!==footer||
      !footer||footer.children.length!==2||footer.lastElementChild!==button||
      !(decline instanceof HTMLButtonElement)||decline.disabled||decline.textContent!=='Decline'||
      !heading.id||dialog.getAttribute('aria-labelledby')!==heading.id)return false;
    const nodes=[heading,action,recipient,field,decline,button];
    return new Set(nodes).size===nodes.length&&nodes.every(n=>n instanceof HTMLElement&&n.ownerDocument===document&&n.isConnected&&dialog.contains(n)&&n.childElementCount===0)&&
      heading.textContent===view.title&&action.textContent===view.action&&recipient.textContent===view.recipient&&
      field.value===view.details&&button.textContent===view.allow&&nodes.every(n=>fileControlExposed(n,dialog));
  }catch{return false;}
}
