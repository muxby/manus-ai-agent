import React,{useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react';
import {type ReviewedHistoryCoordinator,type ReviewedHistoryView} from '../../agent-core/memory/reviewedHistory';
import {REVIEW_HISTORY_BYTES} from '../../agent-core/memory/reviewedHistorySources';
interface Props{view:ReviewedHistoryView;coordinator:ReviewedHistoryCoordinator;onConfirmed:(view:ReviewedHistoryView,count:number)=>void;onDeclined:()=>void;onExpired:()=>void;}
const heading='Review older excerpts',description='Ranked using this conversation on this device. No model is contacted until Send. Related text may not answer your question. Nothing is selected by default.';
const boundary='Availability is checked again when you send. This local service may forward requests; on-device inference is not verified.';
const disclosure='Only this message and your selected older excerpts will be sent, text-only. Recent chat and automatic older-turn recall are excluded for this request. Your saved recall settings do not change. A local restriction for this draft remains until its accepted isolated submission; no selection or receipt is saved. This new answer stays in ordinary visible chat and may be part of future recent chat; it does not become an eligible older-digest source.';
const reason='Completed ordinary chat · this session · same recorded recipient · outside recent history · within 7 days · not suppressed.';
const footer='Confirm only returns to the composer. Press Send separately. The review expires after two minutes or when your draft, session, recipient, sources or exclusions change.';
const limit='Both excerpts would exceed the history byte limit. Choose one.',declineLabel='Use only this message',selectionLabel='Exact selected prior messages';
const modelText=(v:ReviewedHistoryView)=>'Configured recipient: Ollama / '+v.recipient.model;
const questionText=(r:ReviewedHistoryView['rows'][number])=>'[Earlier question, excerpt] '+r.question;
const answerText=(r:ReviewedHistoryView['rows'][number])=>'[Earlier answer, excerpt] '+r.answer;
const selectedText=(m:{role:string;content:string})=>(m.role==='user'?'User: ':'Assistant: ')+m.content;
const statusText=(n:number,bytes:number)=>n+' of 2 turns selected · '+bytes+' / '+REVIEW_HISTORY_BYTES+' prior-context bytes';
const foreground=()=>!document.hidden&&document.hasFocus();
function noGenerated(n:HTMLElement){return ['::before','::after'].every(p=>['none','normal','""',''].includes(getComputedStyle(n,p).content));}
/** Scroll-reachable real layout rather than requiring every visible review
 * line in one viewport. No pointer-only action; actual keyboard works. */
function drawn(dialog:HTMLDialogElement,n:HTMLElement|undefined):n is HTMLElement{
  try{if(!dialog.open||!dialog.isConnected||!n?.isConnected||!dialog.contains(n)||!noGenerated(n)||!noGenerated(dialog))return false;
    for(let el:HTMLElement|null=n,inside=true,depth=0;el;el=el.parentElement){if(++depth>128||el.hidden||el.inert||el.getAttribute('aria-hidden')==='true')return false;
      const css=getComputedStyle(el);if(css.display==='none'||css.visibility!=='visible'||Number(css.opacity)<=.1||css.contentVisibility==='hidden'||(css.clipPath&&css.clipPath!=='none')||(css.clip&&css.clip!=='auto')||(css.maskImage&&css.maskImage!=='none'))return false;
      if(inside&&((['hidden','clip'].includes(css.overflowX)&&el.scrollWidth>el.clientWidth+2)||(['hidden','clip'].includes(css.overflowY)&&el.scrollHeight>el.clientHeight+2)))return false;
      if(el===dialog)inside=false;}
    const root=dialog.getBoundingClientRect(),box=n.getBoundingClientRect(),x=box.left-root.left+dialog.scrollLeft,y=box.top-root.top+dialog.scrollTop;
    return [root.width,root.height,box.width,box.height,x,y].every(Number.isFinite)&&root.width>0&&root.height>0&&box.width>0&&box.height>0&&x>=-2&&y>=-2&&x+box.width<=dialog.scrollWidth+3&&y+box.height<=dialog.scrollHeight+3;
  }catch{return false;}
}
const nameExact=(n:HTMLElement,label:string|null=null,role:string|null=null)=>n.getAttribute('aria-label')===label&&n.getAttribute('aria-describedby')===null&&n.getAttribute('aria-labelledby')===null&&n.getAttribute('title')===null&&n.getAttribute('role')===role;
function plain(d:HTMLDialogElement,n:HTMLElement|undefined,tag:string,text:string,role:string|null=null){
  if(!drawn(d,n)||n.tagName!==tag||!nameExact(n,null,role)||n.textContent!==text||Array.from(n.childNodes).some(x=>x.nodeType!==Node.TEXT_NODE))return false;
  const css=getComputedStyle(n);return parseFloat(css.fontSize)>=8&&css.color!=='transparent'&&!/^rgba\([^)]*,\s*0(?:\.0+)?\)$/.test(css.color);
}
function children(parent:HTMLElement|undefined,list:readonly(HTMLElement|undefined)[],allowText=false){return !!parent&&list.every(Boolean)&&parent.children.length===list.length&&list.every((n,i)=>parent.children.item(i)===n)&&
  (allowText||Array.from(parent.childNodes).every(n=>n.nodeType===Node.ELEMENT_NODE||n.nodeType===Node.COMMENT_NODE||n.nodeType===Node.TEXT_NODE&&!n.textContent?.trim()));}
function presented(d:HTMLDialogElement,refs:ReadonlyMap<string,HTMLElement>,view:ReviewedHistoryView,indexes:readonly number[],out:readonly {role:string;content:string}[],bytes:number,confirmLabel:string){
  try{const get=(k:string)=>refs.get(k),text=(k:string,tag:string,t:string,role:string|null=null)=>plain(d,get(k),tag,t,role);
    const group=(k:string,tag:string,list:readonly(HTMLElement|undefined)[],label:string|null=null,allowText=false)=>{const n=get(k);return drawn(d,n)&&n.tagName===tag&&nameExact(n,label)&&children(n,list,allowText);};
    if(!d.open||d.getAttribute('aria-label')!==null||d.getAttribute('role')!==null||d.getAttribute('aria-labelledby')!=='review-history-heading'||d.getAttribute('aria-describedby')!=='review-history-description'||
      document.getElementById('review-history-heading')!==get('heading')||document.getElementById('review-history-description')!==get('description')||!children(d,[get('content')])||
      !text('heading','H2',heading)||!text('description','P',description)||!group('recipient','DIV',[get('model'),get('endpoint'),get('boundary')])||
      !text('model','P',modelText(view))||!text('endpoint','P',view.recipient.endpoint)||!text('boundary','P',boundary)||!text('disclosure','P',disclosure)||
      !view.rows.length||indexes.length<1||indexes.length>2||out.length!==indexes.length*2||!group('cards','OL',view.rows.map((_,i)=>get('card:'+i))))return false;
    for(let i=0;i<view.rows.length;i++){const row=view.rows[i],k=(p:string)=>'card:'+i+':'+p,checked=indexes.includes(i),over=!checked&&bytes+row.bytes>REVIEW_HISTORY_BYTES;
      const label=get(k('label')),box=get(k('checkbox')),date=get(k('date')),asked=get(k('asked')),answered=get(k('answered'));
      const askedText='Asked '+new Date(row.asked).toLocaleString(),answeredText='Answered '+new Date(row.answered).toLocaleString();
      if(!group('card:'+i,'LI',[label,date,get(k('reason')),get(k('question')),get(k('answer')),...(over?[get(k('limit'))]:[])])||
        !group(k('label'),'LABEL',[box,get(k('caption'))])||!text(k('caption'),'SPAN','Include older turn '+(i+1))||!drawn(d,box)||!(box instanceof HTMLInputElement)||
        box.type!=='checkbox'||box.checked!==checked||box.indeterminate||box.disabled!==(!checked&&(indexes.length>=2||over))||!nameExact(box)||box.getAttribute('aria-checked')!==null||box.labels?.length!==1||box.labels?.item(0)!==label||
        !group(k('date'),'DIV',[asked,answered],null,true)||date?.textContent!==askedText+' · '+answeredText||!text(k('asked'),'TIME',askedText)||asked?.getAttribute('datetime')!==new Date(row.asked).toISOString()||
        !text(k('answered'),'TIME',answeredText)||answered?.getAttribute('datetime')!==new Date(row.answered).toISOString()||!text(k('reason'),'P',reason)||!text(k('question'),'P',questionText(row))||!text(k('answer'),'P',answerText(row))||(over&&!text(k('limit'),'P',limit)))return false;}
    const c=get('confirm'),cancel=get('decline');return group('selection','SECTION',[get('selection-heading'),...out.map((_,i)=>get('selected:'+i))],selectionLabel)&&
      text('selection-heading','P','Selected messages in outgoing order')&&out.every((m,i)=>text('selected:'+i,'P',selectedText(m)))&&text('status','P',statusText(indexes.length,bytes),'status')&&
      group('actions','DIV',[cancel,c])&&c instanceof HTMLButtonElement&&c.type==='button'&&!c.disabled&&text('confirm','BUTTON',confirmLabel)&&cancel instanceof HTMLButtonElement&&cancel.type==='button'&&!cancel.disabled&&text('decline','BUTTON',declineLabel)&&
      text('footer','P',footer)&&group('content','DIV',[get('heading'),get('description'),get('recipient'),get('disclosure'),get('cards'),get('selection'),get('status'),get('actions'),get('footer')]);
  }catch{return false;}
}
export function ReviewedOlderHistoryChooser({view,coordinator,onConfirmed,onDeclined,onExpired}:Props){
  const dialogRef=useRef<HTMLDialogElement>(null),fields=useRef(new Map<string,HTMLElement>());
  const ref=(k:string)=>(n:HTMLElement|null)=>{if(n)fields.current.set(k,n);else fields.current.delete(k);};
  const active=useSyncExternalStore(coordinator.subscribe,coordinator.getView,()=>undefined),[choice,setChoice]=useState<{view:ReviewedHistoryView;indexes:number[]}>({view,indexes:[]});
  const indexes=choice.view===view?choice.indexes:[],bytes=indexes.reduce((n,i)=>n+(view.rows[i]?.bytes??0),0),out=coordinator.selectionPreview(view,indexes);
  const expiredRef=useRef<ReviewedHistoryView|undefined>(undefined),callbacks=useRef({onConfirmed,onDeclined,onExpired});
  useLayoutEffect(()=>{callbacks.current={onConfirmed,onDeclined,onExpired};});
  function expired(){if(expiredRef.current===view)return;expiredRef.current=view;if(coordinator.getView()===view)coordinator.retireDraft();callbacks.current.onExpired();}
  useLayoutEffect(()=>{const d=dialogRef.current;if(!d||active!==view||!coordinator.isReviewCurrent(view)){expired();return;}
    const focus=document.activeElement;try{if(!d.open)d.showModal();}catch{expired();return;}const timer=window.setTimeout(expired,Math.max(0,view.expiresAt-Date.now()));
    return()=>{window.clearTimeout(timer);if(d.open)d.close();if(focus instanceof HTMLElement&&focus.isConnected)focus.focus();};
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[view,coordinator,active]);
  function action(e:React.SyntheticEvent<HTMLElement>){const d=dialogRef.current,n=e.currentTarget;return e.nativeEvent.isTrusted&&foreground()&&!!d?.open&&n.isConnected&&d.contains(n)&&e.target instanceof Node&&n.contains(e.target)&&coordinator.getView()===view&&coordinator.isReviewCurrent(view);}
  const confirmLabel='Confirm '+indexes.length+' reviewed older turn'+(indexes.length===1?'':'s');
  function choose(e:React.ChangeEvent<HTMLInputElement>,i:number){if(!action(e)||fields.current.get('card:'+i+':checkbox')!==e.currentTarget)return;
    const next=e.currentTarget.checked?[...indexes,i]:indexes.filter(n=>n!==i);if(next.length>2||new Set(next).size!==next.length||(next.length&&!coordinator.selectionPreview(view,next)))return;setChoice({view,indexes:next});}
  function confirm(e:React.MouseEvent<HTMLButtonElement>){const d=dialogRef.current,exact=()=>!!d&&dialogRef.current===d&&e.currentTarget===fields.current.get('confirm')&&!!out&&presented(d,fields.current,view,indexes,out,bytes,confirmLabel);
    if(!action(e)||!exact()||!coordinator.confirm(view,indexes)||!exact()){expired();return;}callbacks.current.onConfirmed(view,indexes.length);}
  function decline(e:React.MouseEvent<HTMLButtonElement>){const d=dialogRef.current,n=e.currentTarget;if(!e.nativeEvent.isTrusted||!foreground()||!d?.open||n!==fields.current.get('decline')||n.type!=='button'||n.disabled||!plain(d,n,'BUTTON',declineLabel)||!(e.target instanceof Node)||!n.contains(e.target))return;
    expiredRef.current=view;if(coordinator.getView()===view)coordinator.retireDraft();callbacks.current.onDeclined();}
  if(active!==view)return null;
  return <dialog ref={dialogRef} aria-labelledby="review-history-heading" aria-describedby="review-history-description" className="fixed m-auto max-h-[85vh] w-[min(42rem,95vw)] overflow-auto rounded-xl border border-border-subtle bg-bg-secondary p-5 text-text-primary shadow-xl backdrop:bg-black/60" onCancel={e=>{e.preventDefault();if(e.nativeEvent.isTrusted&&foreground())expired();}}>
    <div ref={ref('content')} className="space-y-3">
      <h2 ref={ref('heading')} id="review-history-heading" className="text-base font-semibold">{heading}</h2>
      <p ref={ref('description')} id="review-history-description" className="text-sm text-text-secondary">{description}</p>
      <div ref={ref('recipient')} className="rounded border border-border-subtle p-2 text-xs space-y-1"><p ref={ref('model')} className="font-medium">{modelText(view)}</p><p ref={ref('endpoint')} className="break-all">{view.recipient.endpoint}</p><p ref={ref('boundary')}>{boundary}</p></div>
      <p ref={ref('disclosure')} className="text-xs text-text-secondary">{disclosure}</p>
      {!view.rows.length&&<p role="status" className="text-sm">No matching eligible older turns. You can use only this message.</p>}
      <ol ref={ref('cards')} className="space-y-3">{view.rows.map((r,i)=>{const checked=indexes.includes(i),over=!checked&&bytes+r.bytes>REVIEW_HISTORY_BYTES,k=(p:string)=>'card:'+i+':'+p;return <li key={i} ref={ref('card:'+i)} className="rounded-lg border border-border-subtle p-3 space-y-2">
        <label ref={ref(k('label'))} className="flex gap-2 items-center text-sm font-medium"><input ref={ref(k('checkbox'))} type="checkbox" checked={checked} disabled={!checked&&(indexes.length>=2||over)} onChange={e=>choose(e,i)}/><span ref={ref(k('caption'))}>{'Include older turn '+(i+1)}</span></label>
        <div ref={ref(k('date'))} className="text-xs text-text-tertiary"><time ref={ref(k('asked'))} dateTime={new Date(r.asked).toISOString()}>{'Asked '+new Date(r.asked).toLocaleString()}</time>{' · '}<time ref={ref(k('answered'))} dateTime={new Date(r.answered).toISOString()}>{'Answered '+new Date(r.answered).toLocaleString()}</time></div>
        <p ref={ref(k('reason'))} className="text-xs text-text-secondary">{reason}</p><p ref={ref(k('question'))} className="whitespace-pre-wrap break-words text-sm">{questionText(r)}</p><p ref={ref(k('answer'))} className="whitespace-pre-wrap break-words text-sm">{answerText(r)}</p>{over&&<p ref={ref(k('limit'))} className="text-xs">{limit}</p>}
      </li>;})}</ol>
      {out&&<section ref={ref('selection')} aria-label={selectionLabel} className="rounded border border-border-subtle p-2 space-y-1"><p ref={ref('selection-heading')} className="text-xs font-medium">Selected messages in outgoing order</p>{out.map((m,i)=><p ref={ref('selected:'+i)} key={i} className="text-xs whitespace-pre-wrap break-words">{selectedText(m)}</p>)}</section>}
      <p ref={ref('status')} role="status" className="text-xs text-text-secondary">{statusText(indexes.length,bytes)}</p>
      <div ref={ref('actions')} className="flex flex-wrap gap-2 justify-end"><button ref={ref('decline')} type="button" className="rounded border border-border-subtle px-3 py-2 text-sm" onClick={decline}>{declineLabel}</button><button ref={ref('confirm')} type="button" className="rounded bg-accent-teal text-black px-3 py-2 text-sm disabled:opacity-40" disabled={!out} onClick={confirm}>{confirmLabel}</button></div>
      <p ref={ref('footer')} className="text-xs text-text-tertiary">{footer}</p>
    </div>
  </dialog>;
}
