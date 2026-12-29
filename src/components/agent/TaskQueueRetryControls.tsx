import React,{useCallback,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {Play,RotateCcw} from 'lucide-react';
import {taskRequiresAttachmentSelection,useTaskQueueStore,type TaskQueueItem} from '../../store/useTaskQueueStore';
import {useAgentStore} from '../../store/useAgentStore';
import {
  captureQueueRetry,matchesQueueRetry,queueRetryControlLabel,queueRetryControlTitle,queueRetryEffect,queueRetryOwnerRecord,
  retryStatus,type QueueRetryReceipt,
} from '../../agent-core/queueRetryReceipt';

type RetryEvent=React.MouseEvent<HTMLButtonElement>;

// Pure presentation. Private selections still require a new explicit
// selection/objective; neither ordinary button calls the legacy ID setter.
export function TaskQueueRetryControls({task,runnerEnabled,available,buttonRef,onCapture,onRetry}:{
  task:TaskQueueItem;runnerEnabled:boolean;available:boolean;
  buttonRef?:React.Ref<HTMLButtonElement>;onCapture:(event:RetryEvent)=>void;onRetry:(event:RetryEvent)=>void;
}){
  if(!retryStatus(task.status))return null;
  if(task.requiresLocalNote){
    return <span className="text-xs text-text-tertiary" title="Select a memory note again and submit a new objective. Previous note access is not reused.">Select note again</span>;
  }
  if(taskRequiresAttachmentSelection(task)){
    return <span className="text-xs text-text-tertiary" title="Select the files again and submit a new objective">Attach again</span>;
  }
  if(!available){
    return <span className="text-xs text-text-tertiary" title="This saved task or its session is not uniquely available for retry. Review the queue or submit a new objective.">Retry unavailable</span>;
  }
  const label=queueRetryControlLabel(task.status,runnerEnabled);
  return <button ref={buttonRef} type="button" title={queueRetryControlTitle(task.status)}
    onClickCapture={onCapture} onClick={onRetry}
    className={'inline-flex shrink-0 items-center gap-1 rounded-lg p-1.5 text-xs text-text-tertiary hover:bg-bg-tertiary '+
      (task.status==='paused'?'hover:text-accent-teal':'hover:text-accent-purple')}>
    {task.status==='paused'?<Play size={13}/>:<RotateCcw size={13}/>}
    <span data-task-retry-label>{label}</span>
  </button>;
}

type OwnedRetry=Readonly<{
  queue:QueueRetryReceipt;scope:string|null;ownerRecord:object;button:HTMLButtonElement;row:HTMLElement;panel:HTMLElement;
}>;
function liveOwner(scope:string|null|undefined,target:string):object|undefined{
  try{
    const state=useAgentStore.getState(),record=queueRetryOwnerRecord(state,scope,target);
    return record&&useAgentStore.getState()===state?record:undefined;
  }catch{return;}
}
function queueCurrent(receipt:QueueRetryReceipt){
  try{
    const state=useTaskQueueStore.getState();
    return matchesQueueRetry(state,receipt)&&useTaskQueueStore.getState()===state;
  }catch{return false;}
}
function exactPresentation({queue,scope,button,row,panel}:OwnedRetry):boolean{
  try{
    const stage=document.querySelectorAll('.workspace-stage');
    if(stage.length!==1||!stage[0].contains(panel)||!panel.isConnected||
      stage[0].querySelectorAll('[data-task-queue-panel="true"]').length!==1||
      panel.getAttribute('data-task-queue-panel')!=='true'||panel.getAttribute('data-task-queue-view')!==(scope===null?'all':'session')||
      panel.getAttribute('data-task-queue-owner')!==(scope===null?null:scope)||
      !row.isConnected||!panel.contains(row)||row.closest('[data-task-queue-panel="true"]')!==panel||
      row.getAttribute('data-task-queue-id')!==queue.taskId||!button.isConnected||!row.contains(button)||
      button.closest('[data-task-queue-row]')!==row||button.type!=='button'||button.disabled||
      button.title!==queueRetryControlTitle(queue.status)||button.textContent!==queueRetryControlLabel(queue.status,queue.runnerEnabled))return false;
    const matches=Array.from(panel.querySelectorAll('[data-task-queue-row]')).filter(el=>el.getAttribute('data-task-queue-id')===queue.taskId);
    const titles=row.querySelectorAll('[data-task-queue-title]'),statuses=row.querySelectorAll('[data-task-queue-status]');
    const history=row.querySelectorAll('[data-task-queue-history-isolated]');
    if(queue.values.historyIsolated===true?history.length!==1||history[0].textContent!=='Earlier chat off for this task and its retries':history.length!==0)return false;
    const labels=button.querySelectorAll('[data-task-retry-label]'),effect=panel.querySelectorAll('[data-task-queue-retry-effect]');
    return matches.length===1&&matches[0]===row&&titles.length===1&&titles[0].textContent===queue.title&&
      statuses.length===1&&statuses[0].textContent===queue.status&&labels.length===1&&
      labels[0].textContent===queueRetryControlLabel(queue.status,queue.runnerEnabled)&&effect.length===1&&
      effect[0].textContent===queueRetryEffect(queue.runnerEnabled)&&button.isConnected&&row.contains(button)&&panel.contains(row);
  }catch{return false;}
}
// Conservative viewport proof. When the visual viewport is exposed, do
// not assume a zoomed, panned or smaller viewport equals the layout viewport.
function visibleViewport(){
  const layoutWidth=window.innerWidth,layoutHeight=window.innerHeight,viewport=window.visualViewport;
  if(![layoutWidth,layoutHeight].every(Number.isFinite)||layoutWidth<=0||layoutHeight<=0)return;
  if(viewport==null)return {viewport,layoutWidth,layoutHeight,width:layoutWidth,height:layoutHeight};
  const {scale,offsetLeft,offsetTop,width,height}=viewport;
  if(scale!==1||offsetLeft!==0||offsetTop!==0||![width,height].every(Number.isFinite)||width<=0||height<=0)return;
  return {viewport,layoutWidth,layoutHeight,width:Math.min(layoutWidth,width),height:Math.min(layoutHeight,height)};
}
const hasMountedDialog=()=>document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]')!==null;
// An actual visible local button, not a clipped row or a concealed older
// control. No DOM scroll/focus or synthetic click is performed here.
function visibleAction({button}:OwnedRetry):boolean{
  try{
    if(!button.isConnected||document.hidden||document.visibilityState!=='visible'||!document.hasFocus()||hasMountedDialog())return false;
    const before=visibleViewport();
    if(!before)return false;
    const box=button.getBoundingClientRect();
    let left=0,top=0,right=before.width,bottom=before.height;
    if(![box.left,box.top,box.right,box.bottom,right,bottom].every(Number.isFinite)||box.width<=0||box.height<=0)return false;
    for(let el:HTMLElement|null=button,depth=0;el;el=el.parentElement){
      if(++depth>128||el.hidden||el.inert||el.getAttribute('aria-hidden')==='true')return false;
      const css=getComputedStyle(el);
      if(css.display==='none'||css.visibility!=='visible'||!Number.isFinite(Number(css.opacity))||Number(css.opacity)<=0)return false;
      if(el===button)continue;
      const rect=el.getBoundingClientRect(),x=rect.left+el.clientLeft,y=rect.top+el.clientTop;
      if(![x,y,el.clientWidth,el.clientHeight].every(Number.isFinite))return false;
      if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowX)){left=Math.max(left,x);right=Math.min(right,x+el.clientWidth);}
      if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowY)){top=Math.max(top,y);bottom=Math.min(bottom,y+el.clientHeight);}
    }
    if(box.left<left||box.top<top||box.right>right||box.bottom>bottom)return false;
    const dx=Math.min(6,box.width/4),dy=Math.min(6,box.height/4);
    const hitAll=[[box.left+dx,box.top+dy],[box.right-dx,box.top+dy],[box.left+dx,box.bottom-dy],[box.right-dx,box.bottom-dy],
      [(box.left+box.right)/2,(box.top+box.bottom)/2]].every(([x,y])=>{
        const hit=document.elementFromPoint(x,y);return !!hit&&button.contains(hit);
      });
    const after=visibleViewport(),now=button.getBoundingClientRect();
    return hitAll&&!!after&&after.viewport===before.viewport&&after.layoutWidth===before.layoutWidth&&
      after.layoutHeight===before.layoutHeight&&after.width===before.width&&after.height===before.height&&
      now.left===box.left&&now.top===box.top&&now.right===box.right&&now.bottom===box.bottom&&
      button.isConnected&&!document.hidden&&document.visibilityState==='visible'&&document.hasFocus()&&!hasMountedDialog();
  }catch{return false;}
}

export function OwnedTaskQueueRetry({task,tasks,runnerEnabled,scope}:{
  task:TaskQueueItem;tasks:readonly TaskQueueItem[];runnerEnabled:boolean;scope:string|null|undefined;
}){
  const [revision,refresh]=useState(0);
  const mounted=useRef(false),pageHidden=useRef(false),buttonRef=useRef<HTMLButtonElement>(null);
  const current=useRef<OwnedRetry|null>(null),activation=useRef<{event:MouseEvent;receipt:OwnedRetry}|null>(null);
  const candidate=useMemo(()=>captureQueueRetry({tasks,runnerEnabled},task),[tasks,runnerEnabled,task,revision]);
  const retire=useCallback((update=true)=>{
    current.current=null;activation.current=null;
    if(update&&mounted.current)refresh(value=>value+1);
  },[]);
  useLayoutEffect(()=>{
    mounted.current=true;
    const agent=useAgentStore.subscribe((next,previous)=>{
      const receipt=current.current,source=receipt?.queue??candidate;
      if(!source)return;
      const n=queueRetryOwnerRecord(next,scope,source.sessionId),p=queueRetryOwnerRecord(previous,scope,source.sessionId);
      if(!n||!p||n!==p||(receipt&&n!==receipt.ownerRecord))retire();
    });
    const queue=useTaskQueueStore.subscribe((next,previous)=>{
      const source=current.current?.queue??candidate;
      // Compare delivered transitions too, not just the restored state.
      if(source&&(!matchesQueueRetry(next,source)||!matchesQueueRetry(previous,source)))retire();
    });
    const visibility=()=>retire();
    const hide=()=>{pageHidden.current=true;retire();};
    const show=()=>{pageHidden.current=false;retire();};
    document.addEventListener('visibilitychange',visibility);
    window.addEventListener('pagehide',hide);window.addEventListener('pageshow',show);
    return ()=>{
      mounted.current=false;agent();queue();
      document.removeEventListener('visibilitychange',visibility);
      window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',show);
      retire(false);
    };
  },[candidate,scope,retire]);
  useLayoutEffect(()=>{
    const button=buttonRef.current;
    const row=button?.closest<HTMLElement>('[data-task-queue-row]');
    const panel=row?.closest<HTMLElement>('[data-task-queue-panel="true"]');
    const ownerRecord=candidate&&liveOwner(scope,candidate.sessionId);
    if(!mounted.current||pageHidden.current||document.hidden||!candidate||scope===undefined||
      !button||!row||!panel||!ownerRecord||!queueCurrent(candidate)){
      retire(false);return;
    }
    const old=current.current;
    if(old&&old.queue===candidate&&old.scope===scope&&old.ownerRecord===ownerRecord&&
      old.button===button&&old.row===row&&old.panel===panel&&exactPresentation(old))return;
    const receipt=Object.freeze({queue:candidate,scope,ownerRecord,button,row,panel});
    if(!exactPresentation(receipt)||liveOwner(scope,candidate.sessionId)!==ownerRecord||!queueCurrent(candidate)||buttonRef.current!==button){
      retire(false);return;
    }
    activation.current=null;current.current=receipt;
  });
  const owns=(receipt:OwnedRetry)=>{
    const identity=()=>mounted.current&&!pageHidden.current&&current.current===receipt&&candidate===receipt.queue&&
      buttonRef.current===receipt.button&&scope===receipt.scope&&!document.hidden;
    try{return identity()&&liveOwner(receipt.scope,receipt.queue.sessionId)===receipt.ownerRecord&&queueCurrent(receipt.queue)&&
      exactPresentation(receipt)&&visibleAction(receipt)&&liveOwner(receipt.scope,receipt.queue.sessionId)===receipt.ownerRecord&&
      queueCurrent(receipt.queue)&&exactPresentation(receipt)&&visibleAction(receipt)&&identity();}
    catch{return false;}
  };
  const onCapture=(event:RetryEvent)=>{
    activation.current=null;
    const receipt=current.current;
    if(event.nativeEvent.isTrusted&&receipt&&event.currentTarget===receipt.button&&owns(receipt))
      activation.current={event:event.nativeEvent,receipt};
  };
  const onRetry=(event:RetryEvent)=>{
    const accepted=activation.current;activation.current=null;
    if(!event.nativeEvent.isTrusted||!accepted||event.nativeEvent!==accepted.event||
      event.currentTarget!==accepted.receipt.button||!owns(accepted.receipt))return;
    const state=useTaskQueueStore.getState();
    if(!owns(accepted.receipt)||useTaskQueueStore.getState()!==state)return;
    // Same exact synchronous action. The store compares actual queue state
    // inside its mutation; no delayed execution or alternate owner.
    state.retryFromUi(accepted.receipt.queue,()=>owns(accepted.receipt));
  };
  return <TaskQueueRetryControls task={task} runnerEnabled={runnerEnabled}
    available={!!candidate&&scope!==undefined&&!!liveOwner(scope,candidate.sessionId)}
    buttonRef={buttonRef} onCapture={onCapture} onRetry={onRetry}/>;
}
