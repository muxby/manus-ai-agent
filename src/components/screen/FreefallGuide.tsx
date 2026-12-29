import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import {FreefallGuideAssist} from './FreefallGuideAssist';
import { center, guideArrow, guideDrawProgress, guideStepBadge, GUIDE_LIMIT, GUIDE_TEXT_LIMIT, parseGuide, type GuideStep, type Pixel } from './freefallGuideGeometry';
import type { OcrGuideCatalogue, OcrGuideOffer } from './windowOcrGuidePoint';
import { localRegionOverlayBounds, type LocalRegionOverlayBounds } from './windowOcrRegions';

type Props = { canvas: HTMLCanvasElement; host: HTMLDivElement; picked: Pixel | null; current: () => boolean;
  surface?:'window'|'selected-image'; ocrOffer?:OcrGuideOffer; ocrChoices?:OcrGuideCatalogue; retireRef?:{current:(()=>void)|null} };
const btn = 'rounded border border-border-subtle px-2 py-1 hover:text-text-primary disabled:opacity-50';
type DrawingReceipt = Readonly<{steps:readonly GuideStep[];at:number;canvas:HTMLCanvasElement;host:HTMLDivElement;
  current:()=>boolean;width:number;height:number}>;
type Drawing = Readonly<{receipt:DrawingReceipt;progress:number;phase:'drawing'|'complete'}>;
// Defensive finite local repaint bound in addition to the upstream duration.
const MAX_DRAW_FRAMES=240;
const sameBounds=(a:LocalRegionOverlayBounds|null,b:LocalRegionOverlayBounds|null):boolean =>
  a===b||!!a&&!!b&&a.left===b.left&&a.top===b.top&&a.width===b.width&&a.height===b.height;

export function FreefallGuide({canvas, host, picked, current, surface='window', retireRef, ocrOffer, ocrChoices}: Props) {
  const imageGuide=surface==='selected-image';
  const [expanded, setExpanded] = useState(false);
  const [assistantOpen,setAssistantOpen]=useState(false);
  const [text, setText] = useState('');
  const [steps, setSteps] = useState<readonly GuideStep[]>([]);
  const [at, setAt] = useState(0);
  const [problem, setProblem] = useState('');
  const [bounds, setBounds] = useState<LocalRegionOverlayBounds | null>(null);
  const layoutReady=useRef(false);
  const refreshLayout=useRef<(()=>void)|null>(null);
  const drawingOwner=useRef<DrawingReceipt|null>(null);
  const pendingFrame=useRef<Readonly<{receipt:DrawingReceipt;id:number}>|null>(null);
  const drawingLayout=useRef<Readonly<{receipt:DrawingReceipt;bounds:LocalRegionOverlayBounds}>|null>(null);
  const [drawing,setDrawing]=useState<Drawing|null>(null);
  const canAct = (e: MouseEvent<HTMLButtonElement>) => e.nativeEvent.isTrusted && e.currentTarget.isConnected && current() &&
    !document.hidden && host.isConnected && host.contains(canvas) && current();

  const measureLayout=useCallback(():LocalRegionOverlayBounds|null => {
    try{
      return current() && host.isConnected && canvas.isConnected && host.contains(canvas)
        ? localRegionOverlayBounds(host.getBoundingClientRect(),canvas.getBoundingClientRect(),host.clientWidth,host.clientHeight)
        : null;
    }catch{return null;}
  },[canvas,host,current]);

  // A gesture can replace only the local drawing lease. A retired callback
  // may not update or resurrect a newer image, plan, step or visual state.
  const retireDrawing=useCallback((paint=true,expected?:DrawingReceipt)=>{
    if(expected&&drawingOwner.current!==expected)return;
    drawingOwner.current=null;drawingLayout.current=null;
    const pending=pendingFrame.current;pendingFrame.current=null;
    if(pending)try{window.cancelAnimationFrame(pending.id);}catch{/* no later frame may own this lease */}
    if(paint)setDrawing(null);
  },[]);

  useLayoutEffect(() => {
    layoutReady.current=false;refreshLayout.current=null;setBounds(null);
    if (!steps.length || !current() || !host.contains(canvas) || typeof ResizeObserver !== 'function') return;
    let active = true;
    function measure() {
      if (!active) return;
      const next=measureLayout();
      const activeDrawing=drawingLayout.current;
      if(activeDrawing&&!sameBounds(activeDrawing.bounds,next))retireDrawing(true,activeDrawing.receipt);
      setBounds(old=>sameBounds(old,next)?old:next);
    }
    let observer: ResizeObserver | undefined;
    try {
      observer = new ResizeObserver(measure); observer.observe(host); observer.observe(canvas);
      layoutReady.current=true;refreshLayout.current=measure;measure();
    } catch { active = false; layoutReady.current=false;refreshLayout.current=null;observer?.disconnect(); setBounds(null); }
    return () => {
      active = false; layoutReady.current=false;
      if(refreshLayout.current===measure)refreshLayout.current=null;
      observer?.disconnect();
    };
  }, [canvas, host, steps, current, measureLayout,retireDrawing]);

  function beginDrawing(plan:readonly GuideStep[],index:number){
    retireDrawing();
    if(!plan[index]||!current()||document.hidden||!host.isConnected||!canvas.isConnected||!host.contains(canvas))return;
    const receipt=Object.freeze({steps:plan,at:index,canvas,host,current,width:canvas.width,height:canvas.height});
    drawingOwner.current=receipt;
    setDrawing(Object.freeze({receipt,progress:0,phase:'drawing'}));
  }

  const drawingReceipt=drawing?.receipt;
  useLayoutEffect(()=>{
    const receipt=drawingReceipt;
    if(!receipt||drawingOwner.current!==receipt)return;
    const owns=()=>{
      try{
        return drawingOwner.current===receipt&&layoutReady.current&&receipt.steps===steps&&receipt.at===at&&receipt.current===current&&
          receipt.canvas===canvas&&receipt.host===host&&receipt.width===canvas.width&&receipt.height===canvas.height&&
          !document.hidden&&document.visibilityState==='visible'&&host.isConnected&&canvas.isConnected&&host.contains(canvas)&&
          current()&&drawingOwner.current===receipt;
      }catch{return false;}
    };
    const initial=measureLayout();
    const valid=()=>owns()&&!!initial&&sameBounds(initial,measureLayout())&&owns();
    const reject=()=>{
      if(drawingOwner.current!==receipt)return;
      // Only the existing successful layout observer may publish a
      // new aligned marker. An invalid animation never grants geometry.
      setBounds(null);retireDrawing(true,receipt);
    };
    if(!initial||!valid()){reject();return;}
    drawingLayout.current=Object.freeze({receipt,bounds:initial});
    const finish=()=>{
      if(!valid()){reject();return;}
      drawingOwner.current=null;drawingLayout.current=null;
      const pending=pendingFrame.current;pendingFrame.current=null;
      if(pending?.receipt===receipt)try{window.cancelAnimationFrame(pending.id);}catch{/* retired */}
      setDrawing(Object.freeze({receipt,progress:1,phase:'complete'}));
    };
    let media:MediaQueryList;
    try{
      media=window.matchMedia('(prefers-reduced-motion: reduce)');
      // If this host cannot verify a reduced-motion preference or animation
      // clock, leave a complete static marker rather than guessing.
      if(media.matches||typeof window.requestAnimationFrame!=='function'||
        typeof window.cancelAnimationFrame!=='function'){finish();return;}
    }catch{finish();return;}
    // The first actual animation frame is the draw-on epoch; timestamps
    // are from this one browser clock, never a desktop/input clock.
    let start:number|undefined,last:number|undefined,frames=0;
    const schedule=()=>{
      if(!valid()){reject();return;}
      try{
        const id=window.requestAnimationFrame(advanceFreefallVisualFrame);
        if(!owns()){window.cancelAnimationFrame(id);reject();return;}
        pendingFrame.current=Object.freeze({receipt,id});
      }catch{finish();}
    };
    function advanceFreefallVisualFrame(now:number){
      // Ignore callbacks from a cancelled/replaced generation even if
      // the host delivers one after cancellation.
      if(drawingOwner.current!==receipt)return;
      if(pendingFrame.current?.receipt===receipt)pendingFrame.current=null;
      if(!valid()){reject();return;}
      let progress:number;
      try{
        if(++frames>MAX_DRAW_FRAMES||!Number.isFinite(now)||(last!==undefined&&now<=last)){finish();return;}
        if(start===undefined)start=now;
        last=now;
        progress=guideDrawProgress(now-start,media.matches);
      }catch{finish();return;}
      if(progress===1){finish();return;}
      if(!valid()){reject();return;}
      setDrawing(Object.freeze({receipt,progress,phase:'drawing'}));
      schedule();
    }
    schedule();
    return ()=>retireDrawing(false,receipt);
  },[drawingReceipt,steps,at,canvas,host,current,measureLayout,retireDrawing]);

  useLayoutEffect(()=>{
    const forget=()=>{
      retireDrawing();setSteps([]);setAt(0);setText('');setProblem('');setExpanded(false);setAssistantOpen(false);
    };
    const hide=()=>{if(document.hidden)forget();};
    document.addEventListener('visibilitychange',hide);
    window.addEventListener('pagehide',forget);
    return ()=>{
      document.removeEventListener('visibilitychange',hide);
      window.removeEventListener('pagehide',forget);
      retireDrawing(false);
    };
  },[retireDrawing]);

  const resetReview = () => { retireDrawing();setSteps([]); setAt(0); setProblem(''); };
  const clear = () => { setText(''); resetReview(); };
  const addPoint = (verb: 'move' | 'click', e: MouseEvent<HTMLButtonElement>) => {
    if (!canAct(e) || !picked) return;
    const next = (text ? text + '\n' : '') + verb + ' ' + picked.x + ' ' + picked.y;
    if (!parseGuide(next, canvas.width, canvas.height)) {
      setProblem('Use up to six valid lines. Edit the draft before adding another point.'); return;
    }
    resetReview(); setText(next);
  };
  const step = steps[at];
  const badge = step && guideStepBadge(step);
  const point = badge && badge.anchor;
  const arrow = point && at > 0 ? guideArrow(center(steps[at-1]), point) : null;
  const draw = drawing&&drawing.receipt.steps===steps&&drawing.receipt.at===at&&drawing.receipt.canvas===canvas&&
    drawing.receipt.host===host&&drawing.receipt.current===current&&drawing.receipt.width===canvas.width&&
    drawing.receipt.height===canvas.height&&(drawing.phase==='complete'||drawingOwner.current===drawing.receipt)?drawing:null;
  const progress=draw?.progress??1;
  return <section data-freefall-guide="" className="mt-2 text-sm text-text-secondary" aria-label={imageGuide?"Selected image guide":"Freefall window guide"}>
    <button type="button" className={btn} aria-expanded={expanded} onClick={e => {
      if (!canAct(e)) return; clear(); setAssistantOpen(false); setExpanded(!expanded);
    }}>{imageGuide ? (expanded?'Close selected image guide':'Open selected image guide') : (expanded?'Close Freefall guide':'Open Freefall guide')}</button>
    {expanded && <>
      {imageGuide ? <p>Rehearse up to {GUIDE_LIMIT} points or hypothetical clicks on this static selected image. No live window or screen is captured, and no desktop input is delivered. Manual rehearsal sends nothing. Optional AI uses a separate text-only review.</p>
        : <p>Rehearse up to {GUIDE_LIMIT} moves or clicks on this still. Manual rehearsal sends nothing. It never clicks or types in the actual window. Optional AI uses a separate text-only review.</p>}
      {!assistantOpen&&<button type="button" className={btn} disabled={Boolean(text)||Boolean(steps.length)}
        onClick={e=>{if(canAct(e)&&!text&&!steps.length)setAssistantOpen(true);}}>Open local AI guide suggestion</button>}
      {assistantOpen?<FreefallGuideAssist canvas={canvas} picked={picked} current={current} retireRef={retireRef} ocrOffer={ocrOffer} ocrChoices={imageGuide?undefined:ocrChoices}
        onClose={()=>setAssistantOpen(false)} onUse={draft=>{
          if(!current()||!parseGuide(draft,canvas.width,canvas.height))return;
          resetReview();setText(draft);setAssistantOpen(false);
        }} /> : <>
      <label>Guide steps
        <textarea className="block w-full rounded border border-border-subtle bg-bg-secondary p-2" rows={3}
          maxLength={GUIDE_TEXT_LIMIT} spellCheck={false} value={text} placeholder={'move 10 10\nclick 30 20'}
          onChange={e => { if (!current()) return; resetReview(); setText(e.target.value.slice(0,GUIDE_TEXT_LIMIT)); }} />
      </label>
      <p>Enter one line per step, or select a spot on the image and add it below. Local image: {canvas.width} × {canvas.height} pixels.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn} disabled={!picked} onClick={e => addPoint('move',e)}>Add move here</button>
        <button type="button" className={btn} disabled={!picked} onClick={e => addPoint('click',e)}>Add click here</button>
        <button type="button" className={btn} disabled={!text} onClick={e => {
          if (!canAct(e)) return;
          const parsed = parseGuide(text, canvas.width, canvas.height);
          resetReview();
          if (!parsed) { setProblem('Use 1–6 lines of move X Y or click X Y with whole pixels inside this image.'); return; }
          const plan=Object.freeze(parsed.map(s=>Object.freeze(s)));
          setSteps(plan);beginDrawing(plan,0);
        }}>Preview guide</button>
        {text && <button type="button" className={btn} onClick={e => { if (canAct(e)) clear(); }}>Clear guide</button>}
      </div>
      {problem && <p role="note">{problem}</p>}
      </>}
      {step && <><p aria-live="polite">Step {at + 1} of {steps.length}: {step.verb} at {step.x}, {step.y} (preview only).</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn} disabled={at === 0} onClick={e => {
            if (canAct(e)&&at>0){retireDrawing();setAt(at-1);}
          }}>Previous guide step</button>
          <button type="button" className={btn} disabled={at+1 >= steps.length} onClick={e => {
            if (canAct(e)&&at+1<steps.length){setAt(at+1);beginDrawing(steps,at+1);}
          }}>Next guide step</button>
          <button type="button" className={btn} onClick={e=>{
            if(!canAct(e))return;
            // A restored transform may not emit a ResizeObserver entry.
            // Only this explicit Replay asks the still-live observer's
            // existing measurement path to qualify the current layout.
            refreshLayout.current?.();
            if(canAct(e))beginDrawing(steps,at);
          }}>Replay current guide animation</button>
        </div>
        <p>Numbered visual rehearsal only. Preview, Next and Replay draw the current step on this still; no other step starts automatically.</p>
        {!bounds && <p>Image alignment unavailable. The visual marker is hidden.</p>}
      </>}
      {point && badge && bounds && current() && createPortal(<svg aria-hidden="true" focusable="false" data-testid="freefall-guide-overlay"
        data-guide-draw-state={draw?.phase??'static'} data-guide-draw-progress={progress}
        viewBox={'0 0 '+canvas.width+' '+canvas.height} preserveAspectRatio="none"
        className="pointer-events-none absolute overflow-hidden text-accent-teal" style={bounds}>
        {arrow && <g stroke="currentColor" fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <path d={arrow.body} pathLength="1" strokeDasharray="1 1" strokeDashoffset={1-progress}/>
          <path d={arrow.head} opacity={progress===1?1:0}/></g>}
        <g data-testid="freefall-guide-step-badge">
          <circle cx={point.x} cy={point.y} r={badge.width/2}
            fill="var(--color-bg-primary)" fillOpacity={.8*progress} stroke="currentColor"
            strokeWidth={step.verb==='click'?2.5:1.75} vectorEffect="non-scaling-stroke"
            pathLength="1" strokeDasharray="1 1" strokeDashoffset={1-progress}/>
          <text x={point.x} y={point.y} textAnchor="middle" dominantBaseline="central" fontSize="12" fontWeight="700"
            fill="var(--color-text-primary)" opacity={progress}>{at+1}</text>
        </g>
      </svg>, host)}
    </>}
  </section>;
}
