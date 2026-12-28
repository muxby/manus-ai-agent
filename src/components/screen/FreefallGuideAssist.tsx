import {useLayoutEffect,useRef,useState,type ChangeEvent,type MouseEvent} from 'react';
import {useSettingsStore} from '../../store/useSettingsStore';
import {useAgentStore} from '../../store/useAgentStore';
import {composerDrafts} from '../../lib/composerDrafts';
import {discardFreefallSuggestion,executeFreefallSuggestion,mcpSuggestionPrimary,
  prepareFreefallSuggestionReview,sameMcpSuggestionPrimary,takeFreefallSuggestion,
  type FreefallSuggestionReview,type FreefallSuggestionResult} from '../../agent-core/mcp/manualMcpModelSuggestion';
import {FREEFALL_TARGET_LIMIT,prepareGuideTargets,validGuideLabel,validGuideObjective,type GuideTarget} from '../../agent-core/mcp/freefallTargetGuide';
import type { OcrGuideOffer } from './windowOcrGuidePoint';
import {parseGuidePoint,type Pixel} from './freefallGuideGeometry';

const button='rounded border border-border-subtle px-2 py-1 hover:text-text-primary disabled:opacity-50';
const settingsKey='ai-agent-settings';

// The keyboard can activate a focused control even while it is clipped or
// covered. For a typed-point confirmation, require the actual current fields
// and Save button to be fully within the modal's visible clipping bounds and
// exposed at five local hit samples. This is DOM observation only, not a
// promise to certify every visible pixel or any OS/window/input authority.
function exposedGuideControl(element:HTMLElement,root:HTMLDialogElement){
  const box=element.getBoundingClientRect();
  const finiteRect=(r:DOMRect)=>[r.left,r.top,r.right,r.bottom,r.width,r.height].every(Number.isFinite)&&r.width>0&&r.height>0;
  if(!element.isConnected||!root.contains(element)||element.closest('dialog')!==root||
      element.getClientRects().length!==1||!finiteRect(box))return false;
  const within=(left:number,top:number,right:number,bottom:number,x=true,y=true)=>
    [left,top,right,bottom].every(Number.isFinite)&&right>left&&bottom>top&&
    (!x||box.left>=left&&box.right<=right)&&(!y||box.top>=top&&box.bottom<=bottom);
  const viewport=window.visualViewport;
  const left=viewport?Math.max(0,viewport.offsetLeft):0,top=viewport?Math.max(0,viewport.offsetTop):0;
  const right=Math.min(document.documentElement.clientWidth,window.innerWidth,
    viewport?viewport.offsetLeft+viewport.width:window.innerWidth);
  const bottom=Math.min(document.documentElement.clientHeight,window.innerHeight,
    viewport?viewport.offsetTop+viewport.height:window.innerHeight);
  if(!within(left,top,right,bottom))return false;

  let inModal=true,reachedModal=false;
  for(let node:HTMLElement|null=element;node;node=node.parentElement){
    const style=getComputedStyle(node),opacity=Number(style.opacity);
    if(!node.isConnected||node.hidden||node.inert||node.hasAttribute('inert')||
        node.getAttribute('aria-hidden')?.trim().toLowerCase()==='true'||
        style.display==='none'||style.visibility!=='visible'||opacity!==1||
        style.getPropertyValue('content-visibility')==='hidden')return false;
    // A real showModal dialog is top-layer content: outer composer/scroll
    // boxes no longer clip it. Still refuse explicitly hidden/inert/opaque
    // ancestor state through the full DOM chain. Within the modal, reject
    // unverified masks/clips and measure the actual ancestor client bounds.
    if(inModal){
      for(const property of ['clip-path','mask-image','-webkit-mask-image','filter']){
        const value=style.getPropertyValue(property);
        if(value&&value!=='none')return false;
      }
      const clip=style.getPropertyValue('clip');
      if(clip&&clip!=='auto')return false;
      const contain=style.getPropertyValue('contain').split(/\s+/);
      const paint=contain.some(value=>value==='paint'||value==='strict'||value==='content')||
        style.getPropertyValue('content-visibility')==='auto';
      const clipX=paint||style.overflowX!=='visible',clipY=paint||style.overflowY!=='visible';
      if(node!==element&&(clipX||clipY)){
        const zoom=style.getPropertyValue('zoom');
        if(style.transform!=='none'||zoom&&zoom!=='1'&&zoom!=='normal')return false;
        const r=node.getBoundingClientRect();
        if(!finiteRect(r)||!within(r.left+node.clientLeft,r.top+node.clientTop,
          r.left+node.clientLeft+node.clientWidth,r.top+node.clientTop+node.clientHeight,clipX,clipY))return false;
      }
      if(node===root){inModal=false;reachedModal=true;}
    }
  }
  if(!reachedModal)return false;
  for(const [x,y] of [[.5,.5],[.2,.2],[.8,.2],[.2,.8],[.8,.8]]){
    const hit=document.elementFromPoint(box.left+x*box.width,box.top+y*box.height);
    if(!hit||!element.contains(hit))return false;
  }
  const after=element.getBoundingClientRect();
  return finiteRect(after)&&box.left===after.left&&box.top===after.top&&box.right===after.right&&box.bottom===after.bottom&&
    element.isConnected&&root.contains(element)&&element.closest('dialog')===root;
}
function savedPrimary(){
  const raw=localStorage.getItem(settingsKey);
  if(raw===null||raw.length>65_536||new TextEncoder().encode(raw).length>65_536)throw Error();
  const state=JSON.parse(raw).state;
  const primary=mcpSuggestionPrimary(state?.modelConfig,state?.providerAccessPoints);
  const live=useSettingsStore.getState();
  if(!sameMcpSuggestionPrimary(primary,mcpSuggestionPrimary(live.modelConfig,live.providerAccessPoints)))throw Error();
  return primary;
}
type Owned=Readonly<{review:FreefallSuggestionReview; width:number;height:number;targets:readonly GuideTarget[];objective:string}>;
type Attempt=Readonly<{owner:Owned; controller:AbortController}>;
type Proposed=Readonly<{owner:Owned;result:FreefallSuggestionResult}>;
type RegionReview=Readonly<{offer:OcrGuideOffer; label:string; input:HTMLInputElement; host:HTMLDivElement; baseTargets:readonly GuideTarget[]}>;
const regionDescription=(review:RegionReview)=>'Approximate line '+(review.offer.proposal.index+1)+
  ', local center '+review.offer.proposal.point.x+', '+review.offer.proposal.point.y+'.';
const regionLabelText=(review:RegionReview)=>'Manual label: '+review.label+
  '. No recognized text, image or desktop position will be used. This is a guide point only.';
type Props={canvas:HTMLCanvasElement;picked:Pixel|null;current:()=>boolean;onUse:(draft:string)=>void;onClose:()=>void;
  ocrOffer?:OcrGuideOffer; retireRef?:{current:(()=>void)|null}};

export function FreefallGuideAssist({canvas,picked,current,onUse,onClose,retireRef,ocrOffer}:Props){
  const [label,setLabel]=useState('');
  const labelRef=useRef('');
  const [typedSource,setTypedSource]=useState(false),typedSourceRef=useRef(false);
  const [typedText,setTypedText]=useState(''),typedTextRef=useRef('');
  const typedChoice=useRef<HTMLInputElement>(null),typedInput=useRef<HTMLInputElement>(null);
  const savePointButton=useRef<HTMLButtonElement>(null);
  const localWidth=canvas.width,localHeight=canvas.height;
  const typedPoint=typedSource?parseGuidePoint(typedText,localWidth,localHeight):null;
  const [regionReview,setRegionReview]=useState<RegionReview>();
  const regionReviewRef=useRef<RegionReview|undefined>(undefined);
  const groupRef=useRef<HTMLDivElement>(null), labelInput=useRef<HTMLInputElement>(null);
  const reviewButton=useRef<HTMLButtonElement>(null), confirmButton=useRef<HTMLButtonElement>(null);
  const regionPanel=useRef<HTMLDivElement>(null), regionDescriptionRef=useRef<HTMLParagraphElement>(null);
  const regionLabelRef=useRef<HTMLParagraphElement>(null);
  const clearRegionReview=()=>{regionReviewRef.current=undefined;setRegionReview(undefined);};
  const changeLabel=(value:string)=>{clearRegionReview();labelRef.current=value;setLabel(value);};
  const changeTypedText=(value:string)=>{typedTextRef.current=value;setTypedText(value);};
  useLayoutEffect(()=>{
    if(regionReviewRef.current&&!regionReviewRef.current.offer.current())clearRegionReview();
  },[ocrOffer]);
  const [objective,setObjective]=useState('');
  const [targets,setTargets]=useState<readonly GuideTarget[]>([]);
  const targetsRef=useRef(targets), objectiveRef=useRef('');
  const [owner,setOwner]=useState<Owned>();
  const ownerRef=useRef<Owned|undefined>(undefined);
  const [attempt,setAttempt]=useState<Attempt>();
  const pending=useRef<Attempt|undefined>(undefined);
  const [proposed,setProposed]=useState<Proposed>();
  const resultRef=useRef<Proposed|undefined>(undefined);
  const [notice,setNotice]=useState('');
  const canAct=(e:MouseEvent<HTMLButtonElement>)=>e.nativeEvent.isTrusted&&e.currentTarget.isConnected&&current()&&!document.hidden;
  function retire(update=true,message=''){
    const review=ownerRef.current, result=resultRef.current, work=pending.current;
    ownerRef.current=undefined; resultRef.current=undefined; pending.current=undefined;
    discardFreefallSuggestion(review?.review,result?.result);
    work?.controller.abort();
    if(update){setOwner(undefined);setAttempt(undefined);setProposed(undefined);setNotice(message);}
  }
  function owns(exact:Owned){
    const live=()=>current()&&!document.hidden&&canvas.width===exact.width&&canvas.height===exact.height&&
      targetsRef.current===exact.targets&&objectiveRef.current===exact.objective&&ownerRef.current===exact;
    try{
      if(!live()||!sameMcpSuggestionPrimary(savedPrimary(),exact.review.primary))return false;
      // Saved settings access can synchronously revoke this selection. Check
      // the same owner and exact request again after reading that state.
      return live();
    }catch{return false;}
  }
  useLayoutEffect(()=>{
    const invalidated=()=>{if(ownerRef.current||pending.current||resultRef.current)retire(true,'The guide review was cleared. Prepare a new review.');};
    const session=useAgentStore.subscribe((next,prev)=>{
      if(next.currentSessionId!==prev.currentSessionId||next.view!==prev.view||!current())invalidated();
    });
    const drafts=composerDrafts.subscribe(()=>{if(!current())invalidated();});
    const settings=useSettingsStore.subscribe((next,prev)=>{
      if(next.modelConfig!==prev.modelConfig||next.providerAccessPoints!==prev.providerAccessPoints)invalidated();
    });
    const storage=(e:StorageEvent)=>{if(e.key===settingsKey||e.key===null)invalidated();};
    const hidden=()=>{if(document.hidden)invalidated();};
    const stop=()=>{regionReviewRef.current=undefined;retire(false);};
    if(retireRef)retireRef.current=stop;
    window.addEventListener('storage',storage);window.addEventListener('pagehide',invalidated);
    document.addEventListener('visibilitychange',hidden);
    return()=>{session();drafts();settings();window.removeEventListener('storage',storage);
      window.removeEventListener('pagehide',invalidated);document.removeEventListener('visibilitychange',hidden);
      if(retireRef?.current===stop)retireRef.current=null;retire(false);};
  },[canvas,current,retireRef]);
  const editTargets=(value:readonly GuideTarget[])=>{retire();targetsRef.current=value;setTargets(value);};
  function changePointSource(event:ChangeEvent<HTMLInputElement>){
    const control=event.currentTarget,host=groupRef.current;
    if(!event.nativeEvent.isTrusted||control!==typedChoice.current||!control.isConnected||
        !host?.contains(control)||pending.current||!current()||document.hidden)return;
    // Switching sources grants no point. A line review belongs only to a
    // trusted picture pick, and cannot survive a switch to typed coordinates.
    clearRegionReview();changeTypedText('');
    typedSourceRef.current=control.checked;setTypedSource(control.checked);
  }
  function saveTyped(e:MouseEvent<HTMLButtonElement>){
    const control=e.currentTarget,host=groupRef.current,input=typedInput.current,
      choice=typedChoice.current,labelField=labelInput.current,baseTargets=targetsRef.current;
    const root=host?.closest('dialog');
    if(!host||!input||!choice||!labelField||!(root instanceof HTMLDialogElement)||!typedPoint)return;
    const modal=()=>{
      try{
        // The visibility check intentionally stops geometry clipping at a
        // genuine top-layer modal. A host that cannot certify that state
        // cannot use typed Save; an open non-modal dialog is not equivalent.
        return root.open&&typeof CSS!=='undefined'&&typeof CSS.supports==='function'&&
          CSS.supports('selector(:modal)')===true&&root.matches(':modal');
      }catch{return false;}
    };
    const exact=()=>savePointButton.current===control&&groupRef.current===host&&typedInput.current===input&&
      typedChoice.current===choice&&labelInput.current===labelField&&targetsRef.current===baseTargets&&
      typedSourceRef.current===true&&typedSource&&typedTextRef.current===typedText&&labelRef.current===label&&
      !pending.current&&!regionReviewRef.current;
    const fields=()=>exact()&&!control.disabled&&!input.disabled&&!choice.disabled&&!labelField.disabled&&choice.checked&&
      input.value===typedText&&labelField.value===label&&root.isConnected&&modal()&&!document.hidden&&
      root.contains(host)&&host.closest('dialog')===root&&root.contains(canvas)&&canvas.closest('dialog')===root&&
      canvas.isConnected&&canvas.width===localWidth&&canvas.height===localHeight&&
      [control,input,choice,labelField].every(element=>host.contains(element)&&exposedGuideControl(element,root))&&exact()&&
      input.value===typedText&&labelField.value===label&&choice.checked&&canvas.width===localWidth&&canvas.height===localHeight&&modal();
    let revoked=false;
    const ownsPoint=()=>{
      if(revoked)return false;
      try{if(e.nativeEvent.isTrusted&&canAct(e)&&fields()&&current()&&fields()&&current()&&exact())return true;}
      catch{/* malformed or retired local surface is not a point */}
      revoked=true;return false;
    };
    // This is one explicit named local pixel, not a picked OCR rectangle,
    // a screen coordinate or a model/desktop action.
    if(!ownsPoint()){
      try{
        if(e.nativeEvent.isTrusted&&current()&&!document.hidden&&groupRef.current===host)
          setNotice(modal()
            ? 'Review the local point and keep its source, fields and Save control visible together before saving.'
            : 'Typed named points require a host that can confirm its active modal. No typed point was saved.');
      }catch{/* a retired or unavailable owner receives no update */}
      return;
    }
    const checked=prepareGuideTargets([...baseTargets,{label,point:typedPoint}],localWidth,localHeight);
    if(!checked){if(ownsPoint())setNotice('Choose up to six different labels and image points.');return;}
    if(!ownsPoint())return;
    retire();
    if(!ownsPoint())return;
    targetsRef.current=checked;setTargets(checked);changeTypedText('');changeLabel('');
  }
  function add(e:MouseEvent<HTMLButtonElement>){
    // Never fall back to the picked point when the typed source is invalid
    // or its render no longer matches the exact source choice.
    if(typedSourceRef.current!==typedSource||typedChoice.current?.checked!==typedSource)return;
    if(typedSource){saveTyped(e);return;}
    if(!canAct(e)||pending.current||regionReviewRef.current||!picked||!validGuideLabel(label))return;
    const checked=prepareGuideTargets([...targetsRef.current,{label,point:picked}],canvas.width,canvas.height);
    if(!checked){setNotice('Choose up to six different labels and image points.');return;}
    editTargets(checked);changeLabel('');
  }
  function reviewRegion(e:MouseEvent<HTMLButtonElement>){
    const button=e.currentTarget, input=labelInput.current, host=groupRef.current, baseTargets=targetsRef.current;
    if(!input||!host||!ocrOffer||typedSourceRef.current||typedSource||typedChoice.current?.checked!==false)return;
    const currentLabel=()=>canAct(e)&&!typedSourceRef.current&&!typedSource&&typedChoice.current?.checked===false&&
      !pending.current&&!regionReviewRef.current&&
      reviewButton.current===button&&!button.disabled&&groupRef.current===host&&host.isConnected&&
      host.contains(button)&&labelInput.current===input&&input.isConnected&&host.contains(input)&&
      validGuideLabel(labelRef.current)&&labelRef.current===label&&input.value===label&&targetsRef.current===baseTargets;
    if(!currentLabel()||!ocrOffer.current()||!currentLabel())return;
    if(!prepareGuideTargets([...baseTargets,{label,point:ocrOffer.proposal.point}],canvas.width,canvas.height)){
      setNotice('Choose a distinct label and point within the six-target limit.');return;
    }
    retire();
    if(!currentLabel()||!ocrOffer.current()||!currentLabel())return;
    const review=Object.freeze({offer:ocrOffer,label,input,host,baseTargets});
    regionReviewRef.current=review;setRegionReview(review);
  }
  function confirmRegion(e:MouseEvent<HTMLButtonElement>,review:RegionReview){
    const button=e.currentTarget,panel=regionPanel.current,detail=regionDescriptionRef.current,labelField=regionLabelRef.current;
    if(!e.nativeEvent.isTrusted||regionReviewRef.current!==review||!panel||!detail||!labelField)return;
    const refs=()=>canAct(e)&&!typedSourceRef.current&&!typedSource&&typedChoice.current?.checked===false&&
      !pending.current&&regionReviewRef.current===review&&regionReview===review&&
      labelRef.current===review.label&&targetsRef.current===review.baseTargets&&groupRef.current===review.host&&review.host.isConnected&&
      labelInput.current===review.input&&review.input.isConnected&&review.host.contains(review.input)&&
      review.input.value===review.label&&confirmButton.current===button&&!button.disabled&&
      regionPanel.current===panel&&panel.isConnected&&review.host.contains(panel)&&panel.contains(button)&&
      regionDescriptionRef.current===detail&&detail.isConnected&&panel.contains(detail)&&
      regionLabelRef.current===labelField&&labelField.isConnected&&panel.contains(labelField);
    const visible=(element:HTMLElement)=>{
      const style=getComputedStyle(element);
      return !element.hidden&&element.getClientRects().length>0&&style.display!=='none'&&
        style.visibility==='visible'&&Number(style.opacity)>0;
    };
    const fields=()=>refs()&&detail.textContent===regionDescription(review)&&labelField.textContent===regionLabelText(review)&&
      [review.host,panel,detail,labelField,button].every(visible)&&refs()&&
      detail.textContent===regionDescription(review)&&labelField.textContent===regionLabelText(review);

    const owns=()=>{try{return refs()&&review.offer.current()&&fields()&&review.offer.current()&&fields();}catch{return false;}};
    const checked=prepareGuideTargets([...review.baseTargets,{label:review.label,point:review.offer.proposal.point}],canvas.width,canvas.height);
    if(!checked||!owns()||!review.offer.bind()||!owns()){
      if(regionReviewRef.current===review)clearRegionReview();return;
    }
    // A named point is only local guide data. Existing later model review,
    // proposal approval and Preview guide remain separate user actions.
    clearRegionReview();editTargets(checked);changeLabel('');
  }
  function prepare(e:MouseEvent<HTMLButtonElement>){
    if(!canAct(e)||pending.current||regionReviewRef.current)return;
    retire();
    try{
      const width=canvas.width,height=canvas.height,targets=targetsRef.current,objective=objectiveRef.current;
      const sourceCurrent=()=>current()&&canvas.width===width&&canvas.height===height&&
        targetsRef.current===targets&&objectiveRef.current===objective;
      const primary=savedPrimary();
      if(!sourceCurrent())return;
      const settings=useSettingsStore.getState();
      const review=prepareFreefallSuggestionReview(targets,width,height,settings.modelConfig,settings.providerAccessPoints,objective);
      if(!sameMcpSuggestionPrimary(primary,review.primary)||!sourceCurrent()){
        discardFreefallSuggestion(review);return;
      }
      const exact=Object.freeze({review,width,height,targets,objective});
      ownerRef.current=exact;setOwner(exact);
    }catch{setNotice('Choose named points and a short objective; select an installed primary Ollama model with a saved loopback endpoint in Settings. No model was contacted.');}
  }
  async function confirm(e:MouseEvent<HTMLButtonElement>,exact:Owned){
    if(!canAct(e)||pending.current||!owns(exact))return;
    const controller=new AbortController(), work=Object.freeze({owner:exact,controller});
    pending.current=work;setAttempt(work);setOwner(undefined);
    const alive=()=>pending.current===work&&owns(exact);
    try{
      const result=await executeFreefallSuggestion(exact.review,controller.signal,alive);
      if(!alive()){discardFreefallSuggestion(undefined,result);return;}
      const next=Object.freeze({owner:exact,result});resultRef.current=next;setProposed(next);
    }catch{
      if(alive())retire(true,'No guide accepted. Check the model or try a new reviewed request. No fallback or retry was sent.');
    }finally{if(pending.current===work){pending.current=undefined;setAttempt(undefined);}}
  }
  const use=(e:MouseEvent<HTMLButtonElement>,exact:Proposed)=>{
    if(!canAct(e)||pending.current||resultRef.current!==exact||!owns(exact.owner))return;
    const draft=takeFreefallSuggestion(exact.owner.review,exact.result,()=>owns(exact.owner));
    retire();
    if(draft!==undefined&&current())onUse(draft);
  };
  return <div ref={groupRef} className="space-y-2 rounded border border-border-subtle p-3" role="group" aria-label="Local AI guide suggestion">
    <p>Optional text-only suggestion. Choose points in this still and enter visible, nonprivate labels for them. Your selected Ollama endpoint receives only the reviewed objective and labels with IDs, not pixels, coordinates, OCR, messages, account details or window names. Loopback is the first hop, not proof of on-device inference. Nothing controls the desktop.</p>
    <label className="flex items-start gap-2">
      <input ref={typedChoice} type="checkbox" checked={typedSource} disabled={!!attempt} onChange={changePointSource}/>
      Enter local pixels instead of picking
    </label>
    {typedSource&&<label className="block">Local image point (X Y)
      <input ref={typedInput} className="block w-full rounded border border-border-subtle bg-bg-secondary p-1"
        value={typedText} maxLength={7} placeholder="20 25" spellCheck={false} disabled={!!attempt}
        onChange={e=>changeTypedText(e.target.value)}/>
      <span className="text-sm">Whole pixels separated by one space, from 0 0 to {localWidth-1} {localHeight-1}. Local image only. Keep these controls in view together when saving.</span>
    </label>}
    <label className="block">Guide target label<input ref={labelInput} className="block w-full rounded border border-border-subtle bg-bg-secondary p-1"
      value={label} maxLength={64} disabled={!!attempt} onChange={e=>changeLabel(e.target.value)}/></label>
    <button ref={savePointButton} type="button" className={button}
      disabled={!(typedSource?typedPoint:picked)||!validGuideLabel(label)||!!attempt||!!regionReview||targets.length===FREEFALL_TARGET_LIMIT}
      onClick={add}>Save named point</button>
    {!typedSource&&ocrOffer&&<button ref={reviewButton} type="button" className={button} disabled={!validGuideLabel(label)||!!attempt||!!regionReview||targets.length===FREEFALL_TARGET_LIMIT}
      onClick={reviewRegion}>Review picked OCR line for named point</button>}
    {!typedSource&&regionReview&&regionReview.offer.current()&&<div ref={regionPanel} role="group" aria-label="Approximate OCR line review" className="space-y-2 rounded border border-border-subtle p-2">
      <p ref={regionDescriptionRef}>{regionDescription(regionReview)}</p>
      <p ref={regionLabelRef} className="whitespace-pre-wrap break-all">{regionLabelText(regionReview)}</p>
      <button ref={confirmButton} type="button" className={button} onClick={e=>confirmRegion(e,regionReview)}>Add reviewed OCR line point</button>
      <button type="button" className={button} onClick={e=>{if(canAct(e)&&regionReviewRef.current===regionReview)clearRegionReview();}}>Cancel OCR line review</button>
    </div>}
    {targets.map((target,index)=><div key={index} className="flex items-center justify-between gap-2">
      <span className="break-all">#{index+1} {target.label} at {target.point.x}, {target.point.y}</span>
      <button type="button" className={button} disabled={!!attempt||!!regionReview} onClick={e=>{if(canAct(e)&&!regionReviewRef.current)editTargets(Object.freeze(targetsRef.current.filter((_,n)=>n!==index)));}}>Remove target {index+1}</button>
    </div>)}
    <label className="block">Guide objective<textarea className="block w-full rounded border border-border-subtle bg-bg-secondary p-1"
      rows={2} value={objective} maxLength={512} disabled={!!attempt}
      onChange={e=>{retire();objectiveRef.current=e.target.value;setObjective(e.target.value);}}/></label>
    {!owner&&!proposed&&!attempt&&<button type="button" className={button} disabled={!targets.length||!validGuideObjective(objective)||!!regionReview} onClick={prepare}>Review AI guide request</button>}
    {owner&&<div className="space-y-2 rounded border border-border-subtle p-2">
      <p>Availability check: GET {owner.review.catalogUrl} (no body). Exact one-time recipient: POST {owner.review.chatUrl}.</p>
      <pre aria-label="Exact AI guide request" dir="ltr" className="max-h-48 overflow-auto whitespace-pre-wrap break-all">{owner.review.body}</pre>
      <button type="button" className={button} onClick={e=>void confirm(e,owner)}>Send reviewed guide once</button>
      <button type="button" className={button} onClick={e=>{if(canAct(e)&&ownerRef.current===owner)retire();}}>Discard request</button>
    </div>}
    {attempt&&<button type="button" className={button} onClick={e=>{if(canAct(e)&&pending.current===attempt)retire(true,'Cancelled locally. The service may already have received the approved request. No retry was sent.');}}>Cancel guide request</button>}
    {proposed&&<div className="space-y-2 rounded border border-border-subtle p-2">
      <p>Untrusted suggestion, validated against your reviewed target IDs. No guide is active until you separately approve and preview it.</p>
      <pre aria-label="Reviewed AI guide proposal" dir="ltr" className="max-h-32 overflow-auto whitespace-pre-wrap break-all">{proposed.result.lines}</pre>
      <button type="button" className={button} onClick={e=>use(e,proposed)}>Use reviewed steps in draft</button>
      <button type="button" className={button} onClick={e=>{if(canAct(e)&&resultRef.current===proposed)retire();}}>Discard suggested steps</button>
    </div>}
    {notice&&<p role="note">{notice}</p>}
    <button type="button" className={button} onClick={e=>{if(canAct(e)){clearRegionReview();retire();onClose();}}}>Close AI guide suggestion</button>
  </div>;
}
