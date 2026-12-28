import {useCallback,useLayoutEffect,useRef,useState,type MouseEvent,type KeyboardEvent} from 'react';
import {composerDrafts,uniqueDraftOwner,type ComposerDraftScope} from '../../lib/composerDrafts';
import {useAgentStore} from '../../store/useAgentStore';
import {ordinaryAttachmentInspectionLiteral,ordinaryAttachmentInspectionMetadata,type OrdinaryAttachmentInspectionMetadata} from '../../tools/attachments';

type Props={scope:ComposerDraftScope;selection:readonly File[];epoch:number;currentEpoch:()=>number};
type Binding=Readonly<{scope:ComposerDraftScope;selection:readonly File[];epoch:number;file:File;metadata:OrdinaryAttachmentInspectionMetadata;owner:object}>;
type Receipt=Readonly<{binding:Binding;generation:number;stage:Element;group:HTMLElement;host:HTMLDivElement;button:HTMLButtonElement;chip:HTMLButtonElement}>;
type Preview=Readonly<{receipt:Receipt;kind:'reading'|'ready'|'refused';literal?:string}>;
const newDraftOwner=Object.freeze({});
const label='Inspect selected text locally';
const closeLabel='Close local file preview';
const controlClass='rounded-lg border border-border-subtle bg-bg-primary/70 px-2.5 py-1 text-xs text-text-secondary hover:text-text-primary';
type AgentSnapshot=ReturnType<typeof useAgentStore.getState>;

function ownerAt(state:AgentSnapshot,scope:ComposerDraftScope):object|undefined{
  try{
    if(state.view!=='workspace'||scope.owner===undefined||
      uniqueDraftOwner(state.currentSessionId,state.sessions)!==scope.owner)return;
    if(scope.owner===null)return newDraftOwner;
    const matches=state.sessions.filter(session=>session?.id===scope.owner);
    return matches.length===1?matches[0]:undefined;
  }catch{return;}
}
function liveOwner(scope:ComposerDraftScope):object|undefined{
  try{
    const state=useAgentStore.getState(),owner=ownerAt(state,scope);
    return owner&&composerDrafts.isCurrent(scope)&&useAgentStore.getState()===state&&
      !document.hidden&&document.visibilityState==='visible'&&composerDrafts.isCurrent(scope)?owner:undefined;
  }catch{return;}
}
function sameMetadata(file:File,expected:OrdinaryAttachmentInspectionMetadata):boolean{
  const actual=ordinaryAttachmentInspectionMetadata(file);
  return !!actual&&actual.name===expected.name&&actual.size===expected.size&&actual.type===expected.type;
}
function visibleViewport(){
  const layoutWidth=window.innerWidth,layoutHeight=window.innerHeight,v=window.visualViewport;
  if(![layoutWidth,layoutHeight].every(Number.isFinite)||layoutWidth<=0||layoutHeight<=0)return;
  if(v==null)return {v,width:layoutWidth,height:layoutHeight,layoutWidth,layoutHeight};
  if(v.scale!==1||v.offsetLeft!==0||v.offsetTop!==0||![v.width,v.height].every(Number.isFinite)||v.width<=0||v.height<=0)return;
  return {v,width:Math.min(layoutWidth,v.width),height:Math.min(layoutHeight,v.height),layoutWidth,layoutHeight};
}
// The actual user action must be on the current exposed local control.
// No focus, DOM movement or synthetic action is performed by this check.
function visibleAction(button:HTMLButtonElement):boolean{
  try{
    const blocked=()=>document.hidden||document.visibilityState!=='visible'||!document.hasFocus()||
      document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]')!==null;
    if(!button.isConnected||button.disabled||blocked())return false;
    const before=visibleViewport(),r=button.getBoundingClientRect();
    if(!before||r.width<=0||r.height<=0||![r.left,r.top,r.right,r.bottom].every(Number.isFinite))return false;
    let l=0,t=0,rr=before.width,bb=before.height;
    for(let el:HTMLElement|null=button,depth=0;el;el=el.parentElement){
      if(++depth>128||el.hidden||el.inert||el.getAttribute('aria-hidden')==='true')return false;
      const style=getComputedStyle(el);
      if(style.display==='none'||style.visibility!=='visible'||!Number.isFinite(Number(style.opacity))||Number(style.opacity)<=0)return false;
      if(el===button)continue;
      const bounds=el.getBoundingClientRect(),x=bounds.left+el.clientLeft,y=bounds.top+el.clientTop;
      if(![x,y,el.clientWidth,el.clientHeight].every(Number.isFinite))return false;
      if(/^(auto|scroll|overlay|hidden|clip)$/.test(style.overflowX)){l=Math.max(l,x);rr=Math.min(rr,x+el.clientWidth);}
      if(/^(auto|scroll|overlay|hidden|clip)$/.test(style.overflowY)){t=Math.max(t,y);bb=Math.min(bb,y+el.clientHeight);}
    }
    if(r.left<l||r.top<t||r.right>rr||r.bottom>bb)return false;
    const dx=Math.min(6,r.width/4),dy=Math.min(6,r.height/4);
    const hits=[[r.left+dx,r.top+dy],[r.right-dx,r.top+dy],[r.left+dx,r.bottom-dy],[r.right-dx,r.bottom-dy],
      [(r.left+r.right)/2,(r.top+r.bottom)/2]].every(([x,y])=>{
        const hit=document.elementFromPoint(x,y);return !!hit&&button.contains(hit);
      });
    const after=visibleViewport(),now=button.getBoundingClientRect();
    return hits&&!!after&&after.v===before.v&&after.layoutWidth===before.layoutWidth&&after.layoutHeight===before.layoutHeight&&
      after.width===before.width&&after.height===before.height&&now.left===r.left&&now.top===r.top&&now.right===r.right&&
      now.bottom===r.bottom&&button.isConnected&&!button.disabled&&!blocked();
  }catch{return false;}
}

/** Inspection of the user's one currently selected ordinary unsent File.
 * No registry read/grant, transfer, model, task, draft, clipboard or storage
 * callback exists here. The File read is not cancelable; late bytes are ignored.
 */
export function PlainAttachmentInspection({scope,selection,epoch,currentEpoch}:Props){
  const [preview,setPreview]=useState<Preview|null>(null);
  const binding=useRef<Binding|null>(null),mounted=useRef(false),pageHidden=useRef(false),generation=useRef(0);
  const activation=useRef<{event:MouseEvent<HTMLButtonElement>['nativeEvent'];receipt:Receipt}|null>(null);
  const active=useRef<Receipt|null>(null);
  const host=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null);
  const close=useRef<HTMLButtonElement>(null),panel=useRef<HTMLElement>(null);
  const file=selection.length===1?selection[0]:undefined;
  const metadata=file&&ordinaryAttachmentInspectionMetadata(file);
  const retire=useCallback((paint=true)=>{
    ++generation.current;activation.current=null;active.current=null;
    if(paint&&mounted.current)setPreview(null);
  },[]);
  useLayoutEffect(()=>{
    mounted.current=true;
    const offAgent=useAgentStore.subscribe((next,previous)=>{
      const current=binding.current;
      if(!current)return;
      if(ownerAt(next,current.scope)!==current.owner||ownerAt(previous,current.scope)!==current.owner)retire();
    });
    const offDraft=composerDrafts.subscribe(()=>{
      if(binding.current&&!composerDrafts.isCurrent(binding.current.scope))retire();
    });
    const visibility=()=>retire();
    const hide=()=>{pageHidden.current=true;retire();};
    const show=()=>{pageHidden.current=false;retire();};
    document.addEventListener('visibilitychange',visibility);
    window.addEventListener('pagehide',hide);window.addEventListener('pageshow',show);
    return ()=>{
      mounted.current=false;binding.current=null;retire(false);offAgent();offDraft();
      document.removeEventListener('visibilitychange',visibility);
      window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',show);
    };
  },[retire]);
  // Rebind only on an actual committed selection/current owner change.
  // Normal replacement of the exact session record retires old review
  // but permits a later independent user click on the newly owned selection.
  useLayoutEffect(()=>{
    const file=selection.length===1?selection[0]:undefined;
    const metadata=file&&ordinaryAttachmentInspectionMetadata(file),owner=liveOwner(scope);
    const next=file&&metadata&&owner&&epoch===currentEpoch()&&!pageHidden.current
      ? Object.freeze({scope,selection,epoch,file,metadata,owner}):null;
    const old=binding.current;
    if(old&&next&&old.scope===next.scope&&old.selection===next.selection&&old.epoch===next.epoch&&
      old.file===next.file&&old.owner===next.owner&&sameMetadata(next.file,old.metadata))return;
    if(!old&&!next)return;
    binding.current=next;retire();
  });
  const chipFor=(container:HTMLDivElement,source:Binding)=>{
    const group=container.parentElement;
    if(!group||!group.isConnected)return;
    const chips=Array.from(group.querySelectorAll<HTMLButtonElement>(':scope > button[title="Remove attachment"]'));
    if(chips.length!==1||chips[0].textContent!==source.metadata.name||!chips[0].isConnected)return;
    return chips[0];
  };
  const current=(receipt:Receipt,requireVisible=false):boolean=>{
    const source=receipt.binding;
    const exact=()=>mounted.current&&!pageHidden.current&&generation.current===receipt.generation&&binding.current===source&&source.scope===scope&&
      source.selection===selection&&source.epoch===epoch&&currentEpoch()===source.epoch&&selection.length===1&&
      selection[0]===source.file&&host.current===receipt.host&&trigger.current===receipt.button&&
      receipt.stage.isConnected&&receipt.group.isConnected&&receipt.host.parentElement===receipt.group&&
      receipt.stage.contains(receipt.group)&&receipt.host.isConnected&&receipt.button.isConnected&&receipt.host.contains(receipt.button)&&
      !document.hidden&&document.visibilityState==='visible';
    try{
      if(!exact()||liveOwner(scope)!==source.owner||!sameMetadata(source.file,source.metadata))return false;
      const stages=document.querySelectorAll('.workspace-stage');
      return stages.length===1&&stages[0]===receipt.stage&&receipt.stage.contains(receipt.host)&&
        receipt.host.querySelectorAll('[data-attachment-inspect-trigger]').length===1&&
        receipt.button.hasAttribute('data-attachment-inspect-trigger')&&receipt.button.type==='button'&&
        receipt.button.textContent===label&&chipFor(receipt.host,source)===receipt.chip&&
        (!requireVisible||visibleAction(receipt.button))&&liveOwner(scope)===source.owner&&
        sameMetadata(source.file,source.metadata)&&chipFor(receipt.host,source)===receipt.chip&&
        (!requireVisible||visibleAction(receipt.button))&&exact();
    }catch{return false;}
  };
  const onCapture=(event:MouseEvent<HTMLButtonElement>)=>{
    activation.current=null;
    const source=binding.current,container=host.current,button=trigger.current,start=generation.current;
    if(!event.nativeEvent.isTrusted||active.current||!source||!container||!button||event.currentTarget!==button||
      !(event.target instanceof Node)||!button.contains(event.target))return;
    const chip=chipFor(container,source),group=container.parentElement,stages=document.querySelectorAll('.workspace-stage');
    if(!chip||!group||stages.length!==1)return;
    const receipt=Object.freeze({binding:source,generation:start,stage:stages[0],group,host:container,button,chip});
    if(current(receipt,true))activation.current={event:event.nativeEvent,receipt};
  };
  const abandon=(receipt:Receipt)=>{if(active.current===receipt)retire();};
  const inspect=async(event:MouseEvent<HTMLButtonElement>)=>{
    const accepted=activation.current;activation.current=null;
    if(!event.nativeEvent.isTrusted||active.current||!accepted||accepted.event!==event.nativeEvent||
      accepted.receipt.button!==event.currentTarget||!(event.target instanceof Node)||
      !accepted.receipt.button.contains(event.target)||!current(accepted.receipt,true))return;
    const receipt=accepted.receipt,source=receipt.binding;
    active.current=receipt;setPreview({receipt,kind:'reading'});
    const stillCurrent=(visible=false)=>active.current===receipt&&current(receipt,visible)&&active.current===receipt;
    try{
      // Resolve the exact selected File's method, then revalidate after
      // potential reentrancy. One local read only, never another source.
      const read=source.file.arrayBuffer;
      if(typeof read!=='function'||!stillCurrent(true)){abandon(receipt);return;}
      const bytes:unknown=await Reflect.apply(read,source.file,[]);
      if(!stillCurrent()){abandon(receipt);return;}
      if(!(bytes instanceof ArrayBuffer)||bytes.byteLength!==source.metadata.size)throw Error('Unavailable selected bytes');
      const literal=ordinaryAttachmentInspectionLiteral(bytes);
      if(!stillCurrent()){abandon(receipt);return;}
      setPreview({receipt,kind:'ready',literal});
    }catch{
      if(stillCurrent())setPreview({receipt,kind:'refused'});
      else abandon(receipt);
    }
  };
  const displayed=preview&&active.current===preview.receipt&&preview.receipt.generation===generation.current&&preview.receipt.binding.scope===scope&&
    preview.receipt.binding.selection===selection&&preview.receipt.binding.epoch===epoch&&epoch===currentEpoch()&&
    selection.length===1&&selection[0]===preview.receipt.binding.file&&!!metadata&&
    metadata.name===preview.receipt.binding.metadata.name&&metadata.size===preview.receipt.binding.metadata.size&&
    metadata.type===preview.receipt.binding.metadata.type&&liveOwner(scope)===preview.receipt.binding.owner&&
    active.current===preview.receipt&&preview.receipt.generation===generation.current&&!pageHidden.current&&!document.hidden?preview:null;
  if(!metadata||scope.owner===undefined||epoch!==currentEpoch())return null;
  const closePreview=(event:MouseEvent<HTMLButtonElement>)=>{
    if(event.nativeEvent.isTrusted&&event.currentTarget===close.current&&event.currentTarget.isConnected&&
      panel.current?.contains(event.currentTarget)&&displayed&&active.current===displayed.receipt)retire();
  };
  const dismiss=(event:KeyboardEvent<HTMLElement>)=>{
    if(event.nativeEvent.isTrusted&&event.key==='Escape'&&event.currentTarget===panel.current&&displayed&&
      active.current===displayed.receipt){event.stopPropagation();event.preventDefault();retire();}
  };
  return <div ref={host} className={displayed?'basis-full min-w-0 space-y-2':'min-w-0'}>
    <button ref={trigger} type="button" data-attachment-inspect-trigger="" aria-expanded={!!displayed}
      className={controlClass} onClickCapture={onCapture} onClick={event=>void inspect(event)}>{label}</button>
    {displayed&&<section ref={panel} aria-label="Local attachment inspection" onKeyDown={dismiss}
      className="w-full min-w-0 space-y-2 rounded-lg border border-border-subtle bg-bg-primary/70 p-2">
      <p className="break-all text-xs text-text-secondary">Selected: {displayed.receipt.binding.metadata.name}</p>
      <p className="text-xs text-text-tertiary">Local preview only. Nothing is sent or added to the task. Send and the existing read/transfer approval are separate; the later read checks the source again.</p>
      {displayed.kind==='reading'&&<p role="status">Reading the selected file locally.</p>}
      {displayed.kind==='refused'&&<p role="status">The selected file is unavailable or is not supported ordinary UTF-8 text. No text was sent.</p>}
      {displayed.kind==='ready'&&<>
        <p className="text-xs text-text-tertiary">Complete escaped text literal, not formatted Markdown or HTML. Quotes and backslash escapes show whitespace and otherwise hidden control characters.</p>
        <pre aria-label="Complete escaped local attachment text" dir="ltr" style={{unicodeBidi:'isolate'}}
          className="max-h-40 overflow-y-auto overscroll-contain whitespace-pre-wrap break-all rounded border border-border-subtle p-2 text-xs text-text-primary">{displayed.literal}</pre>
      </>}
      <button ref={close} type="button" className={controlClass} onClick={closePreview}>{closeLabel}</button>
    </section>}
  </div>;
}
