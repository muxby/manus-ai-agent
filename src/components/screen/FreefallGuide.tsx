import { useLayoutEffect, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import {FreefallGuideAssist} from './FreefallGuideAssist';
import { center, guideArrow, GUIDE_LIMIT, GUIDE_TEXT_LIMIT, parseGuide, type GuideStep, type Pixel } from './freefallGuideGeometry';
import type { OcrGuideCatalogue, OcrGuideOffer } from './windowOcrGuidePoint';
import { localRegionOverlayBounds, type LocalRegionOverlayBounds } from './windowOcrRegions';

type Props = { canvas: HTMLCanvasElement; host: HTMLDivElement; picked: Pixel | null; current: () => boolean;
  surface?:'window'|'selected-image'; ocrOffer?:OcrGuideOffer; ocrChoices?:OcrGuideCatalogue; retireRef?:{current:(()=>void)|null} };
const btn = 'rounded border border-border-subtle px-2 py-1 hover:text-text-primary disabled:opacity-50';

export function FreefallGuide({canvas, host, picked, current, surface='window', retireRef, ocrOffer, ocrChoices}: Props) {
  const imageGuide=surface==='selected-image';
  const [expanded, setExpanded] = useState(false);
  const [assistantOpen,setAssistantOpen]=useState(false);
  const [text, setText] = useState('');
  const [steps, setSteps] = useState<GuideStep[]>([]);
  const [at, setAt] = useState(0);
  const [problem, setProblem] = useState('');
  const [bounds, setBounds] = useState<LocalRegionOverlayBounds | null>(null);
  const canAct = (e: MouseEvent<HTMLButtonElement>) => e.nativeEvent.isTrusted && e.currentTarget.isConnected && current() &&
    !document.hidden && host.isConnected && host.contains(canvas) && current();

  useLayoutEffect(() => {
    setBounds(null);
    if (!steps.length || !current() || !host.contains(canvas) || typeof ResizeObserver !== 'function') return;
    let active = true;
    function measure() {
      if (!active) return;
      try {
        const next = current() && host.isConnected && host.contains(canvas)
          ? localRegionOverlayBounds(host.getBoundingClientRect(),canvas.getBoundingClientRect(),host.clientWidth,host.clientHeight)
          : null;
        setBounds(old => old?.width === next?.width && old?.height === next?.height &&
          old?.left === next?.left && old?.top === next?.top ? old : next);
      } catch { setBounds(null); }
    }
    let observer: ResizeObserver | undefined;
    try {
      observer = new ResizeObserver(measure); observer.observe(host); observer.observe(canvas); measure();
    } catch { active = false; observer?.disconnect(); setBounds(null); }
    return () => { active = false; observer?.disconnect(); };
  }, [canvas, host, steps, current]);

  const resetReview = () => { setSteps([]); setAt(0); setProblem(''); };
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
  const point = step && center(step);
  const arrow = point && at > 0 ? guideArrow(center(steps[at-1]), point) : null;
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
          setSteps(parsed);
        }}>Preview guide</button>
        {text && <button type="button" className={btn} onClick={e => { if (canAct(e)) clear(); }}>Clear guide</button>}
      </div>
      {problem && <p role="note">{problem}</p>}
      </>}
      {step && <><p aria-live="polite">Step {at + 1} of {steps.length}: {step.verb} at {step.x}, {step.y} (preview only).</p>
        <div className="flex gap-2">
          <button type="button" className={btn} disabled={at === 0} onClick={e => { if (canAct(e)) setAt(Math.max(0,at-1)); }}>Previous guide step</button>
          <button type="button" className={btn} disabled={at+1 >= steps.length} onClick={e => { if (canAct(e)) setAt(Math.min(steps.length-1,at+1)); }}>Next guide step</button>
        </div>
        {!bounds && <p>Image alignment unavailable. The visual marker is hidden.</p>}
      </>}
      {point && bounds && current() && createPortal(<svg aria-hidden="true" focusable="false" data-testid="freefall-guide-overlay"
        viewBox={'0 0 '+canvas.width+' '+canvas.height} preserveAspectRatio="none"
        className="pointer-events-none absolute overflow-hidden text-accent-teal" style={bounds}>
        {arrow && <g stroke="currentColor" fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <path d={arrow.body}/><path d={arrow.head}/></g>}
        <circle cx={point.x} cy={point.y} r={step.verb === 'click' ? 8 : 5}
          fill="none" stroke="currentColor" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        <circle cx={point.x} cy={point.y} r="1.5" fill="currentColor"/>
      </svg>, host)}
    </>}
  </section>;
}
