import React,{useId,useLayoutEffect,useRef} from 'react';
import {createPortal} from 'react-dom';
import {bindAssignedReviewDialog,captureAssignedReview,confirmAssignedReview,declineAssignedReview} from '../../agent-core/genuineTeamPanel';
import type {ReviewControls,ReviewView} from '../../agent-core/genuineTeamReviewControls';

export function AssignedReviewDialog({view}:{view:ReviewView}){
  const label=useId(),dialog=useRef<HTMLDialogElement>(null),heading=useRef<HTMLHeadingElement>(null),
    action=useRef<HTMLParagraphElement>(null),recipient=useRef<HTMLParagraphElement>(null),
    field=useRef<HTMLTextAreaElement>(null),button=useRef<HTMLButtonElement>(null),mounted=useRef<ReviewView|null>(null);
  useLayoutEffect(()=>{
    const node=dialog.current;if(!node)return;
    mounted.current=view;
    try{node.showModal();if(!bindAssignedReviewDialog(view,node))declineAssignedReview(view);}catch{declineAssignedReview(view);}
    return ()=>{
      mounted.current=null;if(node.open)node.close();
      // React StrictMode replays mount effects immediately. A genuinely
      // removed presenter never leaves a later mount with an old decision.
      queueMicrotask(()=>{if(mounted.current!==view)declineAssignedReview(view);});
    };
  },[view]);
  const controls=():ReviewControls|null=>{
    if(!dialog.current||!heading.current||!action.current||!recipient.current||!field.current||!button.current)return null;
    return {dialog:dialog.current,heading:heading.current,action:action.current,recipient:recipient.current,
      field:field.current,button:button.current};
  };
  // Portal avoids clipping by the compact coordination pane; native modal
  // traps focus and blocks other actions. Escape/refusal never grant access.
  return createPortal(<dialog ref={dialog} aria-labelledby={label}
    className="m-auto w-[min(30rem,94vw)] max-h-[94vh] overflow-auto rounded-lg border border-border-subtle bg-bg-primary p-4 text-text-primary shadow-xl backdrop:bg-black/50"
    onCancel={e=>{e.preventDefault();declineAssignedReview(view);}}
    onClose={e=>{if(!e.currentTarget.open)declineAssignedReview(view);}}>
    <h3 ref={heading} id={label} className="text-base font-semibold">{view.title}</h3>
    <p ref={action} className="mt-2 text-sm">{view.action}</p>
    <p ref={recipient} className="mt-2 break-all text-xs">{view.recipient}</p>
    <textarea ref={field} value={view.details} readOnly aria-label="Exact worker review details" spellCheck={false}
      className={'mt-3 block w-full resize-none rounded border border-border-subtle bg-bg-secondary p-2 font-mono text-xs '+
        (view.layout==='pair'?'h-[min(18rem,35vh)]':'h-32')}/>
    <div className="mt-4 flex flex-wrap justify-end gap-2">
      <button type="button" autoFocus className="rounded border border-border-subtle px-3 py-1 text-sm"
        onClick={()=>declineAssignedReview(view)}>Decline</button>
      <button ref={button} type="button" className="rounded bg-accent-purple px-3 py-1 text-sm font-semibold text-white"
        onClickCapture={e=>{const c=controls();if(c)captureAssignedReview(view,c,e.nativeEvent);}}
        onClick={e=>{const c=controls();if(c)confirmAssignedReview(view,c,e.nativeEvent);}}>{view.allow}</button>
    </div>
  </dialog>,document.body);
}
