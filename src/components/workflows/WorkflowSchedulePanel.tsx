import {useEffect,useLayoutEffect,useRef,useState,type MouseEvent} from 'react';
import {WORKFLOW_PRESETS_KEY,loadPresetInventory,type PresetInventory} from './workflowPresets';
import {WORKFLOW_SCHEDULE_KEY,MAX_REVIEW_DELAY_MS,digestPresetDiagram,enableReviewSchedule,loadReviewSchedules,
  reviewScheduleState,revokeReviewSchedule,type ReviewSchedule,type ScheduleSnapshot} from '../../agent-core/workflows/workflowSchedule';

type Props=Readonly<{ready:boolean;current:()=>boolean;canPrepare:()=>boolean;onChoose:(inventory:PresetInventory,name:string)=>void}>;
const button='rounded border border-border-subtle px-2 py-1 text-text-primary hover:bg-bg-tertiary disabled:opacity-40';
const field='w-full rounded border border-border-subtle bg-bg-primary px-2 py-1 text-text-primary';
function err(error:unknown){return error instanceof Error?error.message:'Review reminders are unavailable.';}
/** This component has no reference to a queue, model, registry or agent runner.
 * A due entry can only reopen the standard task form after the user clicks. */
export function WorkflowSchedulePanel({ready,current,canPrepare,onChoose}:Props){
  const [open,setOpen]=useState(false),[view,setView]=useState<ScheduleSnapshot>(),[inventory,setInventory]=useState<PresetInventory>();
  const [name,setName]=useState(''),[due,setDue]=useState(''),[pending,setPending]=useState<ReviewSchedule>(),[notice,setNotice]=useState('');
  const [now,setNow]=useState(()=>Date.now());
  const mounted=useRef(false),revision=useRef(0),root=useRef<HTMLDivElement>(null);
  // A due selection awaits a digest. A transient loss of preparation readiness
  // invalidates that click even if the draft is emptied before hashing ends.
  const prepareEpoch=useRef(0);
  useLayoutEffect(()=>{prepareEpoch.current++;},[ready]);
  function refresh(){
    const snap=loadReviewSchedules(localStorage),lib=loadPresetInventory(localStorage);
    setView(snap);setInventory(lib);setNow(Date.now());return {snap,lib};
  }
  useEffect(()=>{
    mounted.current=true;
    // On idle startup only read reminder metadata to paint its due badge.
    // Reading saved diagrams is deferred until a person opens/selects a review.
    function read(){try{setView(loadReviewSchedules(localStorage));setNow(Date.now());}catch{setView(undefined);}}
    read();
    const changed=(event:StorageEvent)=>{if(event.key===null||[WORKFLOW_PRESETS_KEY,WORKFLOW_SCHEDULE_KEY].includes(event.key)){
      revision.current++;setPending(undefined);if(event.key===null||event.key===WORKFLOW_PRESETS_KEY){setInventory(undefined);setNotice('Saved presets changed. Close and reopen the reminder settings.');}read();
    }};
    const foreground=()=>{prepareEpoch.current++;if(!document.hidden)read();};
    window.addEventListener('storage',changed);document.addEventListener('visibilitychange',foreground);
    return ()=>{mounted.current=false;revision.current++;window.removeEventListener('storage',changed);document.removeEventListener('visibilitychange',foreground);};
  },[]);
  useEffect(()=>{
    if(!view)return;
    const next=view.entries.filter(row=>row.due>now).sort((a,b)=>a.due-b.due)[0];
    if(!next)return;
    // Presentation only. This timer cannot propose, queue or run any task.
    const timer=setTimeout(()=>setNow(Date.now()),Math.min(60_000,Math.max(1,next.due-Date.now())));
    return ()=>clearTimeout(timer);
  },[view,now]);
  const trusted=(e:MouseEvent<HTMLButtonElement>)=>e.nativeEvent.isTrusted&&e.currentTarget.isConnected&&
    root.current?.contains(e.currentTarget)&&!e.currentTarget.disabled&&current();
  const invalidate=()=>{revision.current++;setPending(undefined);setNotice('');};
  function toggle(e:MouseEvent<HTMLButtonElement>){
    if(!trusted(e))return;invalidate();
    try{refresh();setOpen(!open);}catch(error){setOpen(true);setNotice(err(error));}
  }
  async function review(e:MouseEvent<HTMLButtonElement>){
    if(!trusted(e)||!view||!inventory)return;
    invalidate();const epoch=revision.current,entry=inventory.entries.find(row=>row.name===name),when=new Date(due).getTime(),at=Date.now();
    if(!entry||!Number.isSafeInteger(when)||when<=at||when-at>MAX_REVIEW_DELAY_MS){setNotice('Choose a saved preset and future local time within 31 days.');return;}
    try{
      const diagramDigest=await digestPresetDiagram(entry.diagram);
      if(!mounted.current||revision.current!==epoch||!current())return;
      if(localStorage.getItem(WORKFLOW_PRESETS_KEY)!==inventory.raw||localStorage.getItem(WORKFLOW_SCHEDULE_KEY)!==view.raw)throw Error('Saved choices changed. Refresh and review again.');
      setPending(Object.freeze({id:crypto.randomUUID(),preset:entry.name,diagramDigest,createdAt:at,due:when}));
    }catch(error){if(mounted.current&&epoch===revision.current)setNotice(err(error));}
  }
  function confirm(e:MouseEvent<HTMLButtonElement>){
    if(!trusted(e)||!pending||!view||!inventory)return;
    try{
      if(localStorage.getItem(WORKFLOW_PRESETS_KEY)!==inventory.raw)throw Error('Preset changed. Refresh and review again.');
      setView(enableReviewSchedule(localStorage,view,pending,Date.now()));invalidate();setNotice('Review reminder enabled. No workflow was run.');
    }catch(error){invalidate();setNotice(err(error));}
  }
  function revoke(e:MouseEvent<HTMLButtonElement>,id:string){
    if(!trusted(e)||!view)return;
    try{setView(revokeReviewSchedule(localStorage,view,id));invalidate();setNotice('Reminder removed.');}
    catch(error){setNotice(err(error));}
  }
  async function choose(e:MouseEvent<HTMLButtonElement>,row:ReviewSchedule){
    if(!trusted(e)||!ready||!canPrepare()||!view||reviewScheduleState(row,Date.now())!=='due')return;
    invalidate();const epoch=revision.current,selection=prepareEpoch.current;
    try{
      const {snap,lib}=refresh(),entry=lib.entries.find(item=>item.name===row.preset);
      if(snap.raw!==view.raw||!entry||await digestPresetDiagram(entry.diagram)!==row.diagramDigest)throw Error('The scheduled preset changed or was removed. Review it in Workflows and configure a new reminder.');
      if(!mounted.current||epoch!==revision.current||selection!==prepareEpoch.current||!canPrepare())return;
      if(localStorage.getItem(WORKFLOW_PRESETS_KEY)!==lib.raw||localStorage.getItem(WORKFLOW_SCHEDULE_KEY)!==snap.raw)throw Error('Saved choices changed. Refresh and review again.');
      setOpen(false);onChoose(lib,entry.name);
    }catch(error){if(mounted.current&&epoch===revision.current)setNotice(err(error));}
  }
  const dueCount=view?.entries.filter(row=>reviewScheduleState(row,now)==='due').length??0;
  return <div ref={root} className="text-xs text-text-secondary">
    <button type="button" className={button} onClick={toggle} aria-expanded={open}>Workflow reminders{dueCount?` · ${dueCount} due`:''}</button>
    {open&&<section aria-label="Workflow review reminders" className="mt-2 space-y-2 rounded border border-border-subtle bg-bg-secondary p-2">
      <p>Reminders appear here when Manus is open or next reopened. They never run a workflow or save its input or permissions.</p>
      {!ready&&<p>You can manage or remove reminders now. To prepare a due preset, use local Ollama and an empty composer with no selected note or attachment. Your draft stays untouched.</p>}
      <label>Preset for reminder<select className={field} value={name} onChange={e=>{invalidate();setName(e.currentTarget.value);}}>
        <option value="">Choose a saved preset</option>{inventory?.entries.map(r=><option key={r.name}>{r.name}</option>)}
      </select></label>
      <label>Local reminder time<input type="datetime-local" className={field} value={due} onChange={e=>{invalidate();setDue(e.currentTarget.value);}}/></label>
      <button type="button" className={button} disabled={!name||!due} onClick={review}>Review reminder settings</button>
      {pending&&<div className="space-y-1 rounded border border-border-subtle p-2">
        <p>Show a one-time reminder for “{pending.preset}” at {new Date(pending.due).toLocaleString()}. No task will start.</p>
        <button type="button" className={button} onClick={confirm}>Enable this reminder</button>
      </div>}
      {view?.entries.map(row=><div key={row.id} className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-2">
        <span>{row.preset} · {new Date(row.due).toLocaleString()} · {reviewScheduleState(row,now)==='due'?'Due for review':'Upcoming'}</span>
        {reviewScheduleState(row,now)==='due'&&<button type="button" className={button} disabled={!ready} onClick={e=>choose(e,row)}>Choose due preset for review</button>}
        <button type="button" className={button} onClick={e=>revoke(e,row.id)}>Remove reminder</button>
      </div>)}
      {notice&&<p role="status">{notice}</p>}
    </section>}
  </div>;
}
