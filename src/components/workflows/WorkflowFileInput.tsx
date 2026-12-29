import {useCallback,useLayoutEffect,useRef,useState,type MouseEvent,type ChangeEvent} from 'react';
import {flushSync} from 'react-dom';
import {ATTACHMENT_EXTENSIONS,ordinaryAttachmentInspectionMetadata,type OrdinaryAttachmentInspectionMetadata} from '../../tools/attachments';
import {createWorkflowResultReuseOwner,type WorkflowResultReuseOwner} from './workflowResultReuse';
import {branchDraftControlExposed,workflowBranchOwnerRecord} from './workflowBranchComposerDraft';
import {useAgentStore} from '../../store/useAgentStore';
import {inspectWorkflowFileInput,type ReviewedWorkflowFileText,type WorkflowFileInputLease} from './workflowFileInputText';

const chooseLabel='Choose workflow input file';
const reviewLabel='Review selected workflow file locally';
const applyLabel='Use reviewed file text as input';
const previewLabel='Exact reviewed workflow file text (escaped)';
const stale='The selected file, workflow or input changed. Choose the file again; nothing was imported.';
const buttonClass='nodrag nowheel rounded border border-border-subtle bg-bg-primary px-2 py-1 text-[10px] font-semibold hover:bg-bg-tertiary disabled:opacity-50';
const acceptedExtensions=ATTACHMENT_EXTENSIONS.split(',').filter(ext=>ext!=='.html'&&ext!=='.htm').join(',');
type Binding=Readonly<{owner:WorkflowResultReuseOwner;ownerRecord:object;releaseOwner:()=>void;lease:WorkflowFileInputLease;input:HTMLInputElement}>;
type Picked=Readonly<{binding:Binding;file:File;metadata:OrdinaryAttachmentInspectionMetadata}>;
type Selection=Readonly<{phase:'choosing';binding:Binding}>|Readonly<Picked&{phase:'selected'|'reading'}>|Readonly<Picked&{phase:'reviewed';review:ReviewedWorkflowFileText}>;
type Reviewed=Extract<Selection,{phase:'reviewed'}>;
type ApplyReceipt=Readonly<{event:MouseEvent<HTMLButtonElement>['nativeEvent'];selection:Reviewed;
  button:HTMLButtonElement;field:HTMLTextAreaElement;row:HTMLParagraphElement}>;
const fileLabel=(metadata:OrdinaryAttachmentInspectionMetadata)=>'Selected file: '+metadata.name+' · '+metadata.size+' bytes';

function sameFile(source:Picked):boolean{
  try{
    const files=source.binding.input.files,actual=ordinaryAttachmentInspectionMetadata(source.file);
    return !!files&&files.length===1&&files[0]===source.file&&!!actual&&
      actual.name===source.metadata.name&&actual.size===source.metadata.size&&actual.type===source.metadata.type;
  }catch{return false;}
}

// Supplement the existing branch control exposure guard for this new flow:
// an outer nonclipping ancestor can still remap an inner clipping box.
// Only unit layout axes/pure translations are verified; no reflow or scroll.
function fileControlExposed(control:HTMLElement):boolean{
  try{
    let measured=false;
    for(let node=control.parentElement,depth=0;node;node=node.parentElement){
      if(++depth>128)return false;
      const css=getComputedStyle(node),paint=css.getPropertyValue('contain').split(/\s+/)
        .some(value=>['paint','strict','content'].includes(value))||css.getPropertyValue('content-visibility')==='auto';
      measured||=paint||css.overflowX!=='visible'||css.overflowY!=='visible';
      if(!measured)continue;
      const scale=css.getPropertyValue('scale').trim(),rotate=css.getPropertyValue('rotate').trim(),
        zoom=css.getPropertyValue('zoom').trim(),perspective=css.getPropertyValue('perspective').trim(),path=css.getPropertyValue('offset-path').trim();
      if(scale&&scale!=='none'&&!/^1(?: 1(?: 1)?)?$/.test(scale)||rotate&&rotate!=='none'&&rotate!=='0deg'||
        zoom&&zoom!=='normal'&&zoom!=='1'||perspective&&perspective!=='none'||path&&path!=='none')return false;
      if(css.transform!=='none'){
        if(typeof DOMMatrixReadOnly!=='function')return false;
        const matrix=new DOMMatrixReadOnly(css.transform);
        if(!matrix.is2D||matrix.a!==1||matrix.b!==0||matrix.c!==0||matrix.d!==1)return false;
      }
    }
    return branchDraftControlExposed(control);
  }catch{return false;}
}

/** One ordinary local file, reviewed into an initially empty workflow input.
 * No workspace/attachment grant, model, tool, clipboard, graph or storage
 * callback. Reading the selected File is not cancellable; late bytes expire. */
export function WorkflowFileInput({available,acquire}:{available:boolean;acquire:()=>WorkflowFileInputLease|undefined}){
  const mounted=useRef(false),live=useRef<Selection|null>(null);
  const [selection,setSelection]=useState<Selection|null>(null),[notice,setNotice]=useState('');
  const [pickerIssue,setPickerIssue]=useState(0);
  const picker=useRef<HTMLInputElement>(null),choose=useRef<HTMLButtonElement>(null),reviewButton=useRef<HTMLButtonElement>(null);
  const applyButton=useRef<HTMLButtonElement>(null),label=useRef<HTMLParagraphElement>(null),preview=useRef<HTMLTextAreaElement>(null);
  const activation=useRef<ApplyReceipt|null>(null);
  const retire=useCallback((message='')=>{
    const before=live.current;live.current=null;activation.current=null;
    before?.binding.releaseOwner();before?.binding.owner.dispose();
    try{if(picker.current)picker.current.value='';}catch{/* The local receipt is already gone. */}
    if(mounted.current){setSelection(null);setNotice(message);}
  },[]);
  useLayoutEffect(()=>{
    mounted.current=true;
    return ()=>{mounted.current=false;retire();};
  },[retire]);
  useLayoutEffect(()=>{
    const input=picker.current,cancelled=()=>{
      if(input===picker.current&&live.current?.phase==='choosing'&&live.current.binding.input===input)retire('File selection cancelled.');
    };
    input?.addEventListener('cancel',cancelled);
    return ()=>{input?.removeEventListener('cancel',cancelled);};
  },[pickerIssue,retire]);
  useLayoutEffect(()=>{if(!available&&live.current)retire(stale);},[available,retire]);
  const publish=(next:Selection)=>{
    live.current=next;
    if(mounted.current){setSelection(next);setNotice('');}
  };
  const identity=(expected:Selection):boolean=>{
    try{
      const refs=()=>mounted.current&&live.current===expected&&expected.binding.input===picker.current;
      const state=useAgentStore.getState();
      return refs()&&workflowBranchOwnerRecord(state)===expected.binding.ownerRecord&&useAgentStore.getState()===state&&
        expected.binding.lease.identity()&&refs();
    }catch{return false;}
  };
  const current=(expected:Selection):boolean=>{
    try{
      const refs=()=>expected.binding.input.isConnected&&!expected.binding.input.disabled&&
        expected.binding.input.type==='file'&&!expected.binding.input.multiple&&!document.hidden;
      const fileCurrent=()=>expected.phase==='choosing'||sameFile(expected);
      return identity(expected)&&refs()&&fileCurrent()&&expected.binding.owner.current()&&expected.binding.lease.current()&&
        refs()&&fileCurrent()&&identity(expected);
    }catch{return false;}
  };
  const trusted=(event:MouseEvent<HTMLButtonElement>,control:HTMLButtonElement|null,text:string)=>{
    const button=event.currentTarget;
    return event.nativeEvent.isTrusted&&control===button&&button.type==='button'&&button.textContent===text&&!button.disabled&&
      event.target instanceof Node&&button.contains(event.target)&&fileControlExposed(button)&&
      !document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]');
  };
  const openPicker=(event:MouseEvent<HTMLButtonElement>)=>{
    if(!available||!trusted(event,choose.current,chooseLabel))return;
    const prior=picker.current,lease=acquire(),ownerRecord=workflowBranchOwnerRecord(useAgentStore.getState());
    if(!prior||!lease||!ownerRecord||!lease.current()){retire(stale);return;}
    retire();
    // Retiring a selection cannot make a later native response belong to
    // the next picker. Each issuance gets its own exact DOM input; commit
    // it synchronously within this genuine user activation.
    try{flushSync(()=>setPickerIssue(issue=>issue+1));}catch{retire('Could not open the local file picker.');return;}
    const input=picker.current;
    if(!mounted.current||!input||input===prior||prior.isConnected||!input.isConnected||input.disabled||
      !trusted(event,choose.current,chooseLabel)||workflowBranchOwnerRecord(useAgentStore.getState())!==ownerRecord||
      !lease.current()){retire(stale);return;}
    const owner=createWorkflowResultReuseOwner(()=>{
      if(live.current?.binding.owner===owner)retire(stale);
    });
    let release=()=>{};
    const binding=Object.freeze({input,owner,ownerRecord,lease,releaseOwner:()=>release()});
    const picking=Object.freeze({phase:'choosing' as const,binding});
    publish(picking);
    // A same-ID record replacement must retire the actual file/review UI
    // and pending read, even with no completed branch result to rerender.
    release=useAgentStore.subscribe((next,previous)=>{
      if(live.current?.binding===binding&&
        (workflowBranchOwnerRecord(next)!==ownerRecord||workflowBranchOwnerRecord(previous)!==ownerRecord))retire(stale);
    });
    if(live.current!==picking){release();return;}
    if(!current(picking)){retire(stale);return;}
    try{input.click();}catch{retire('Could not open the local file picker.');}
  };
  const receive=(event:ChangeEvent<HTMLInputElement>)=>{
    const picking=live.current,input=event.currentTarget;
    // A detached earlier picker may finish after the next issuance. It
    // cannot read, change or retire the new exact receipt.
    if(input!==picker.current)return;
    // A DOM-dispatched change during an outstanding picker is not an
    // actual browser file selection. Retire the receipt rather than read it.
    if(!event.nativeEvent.isTrusted||!picking||picking.phase!=='choosing'||input!==picking.binding.input||!current(picking)){
      if(live.current)retire(stale);else input.value='';
      return;
    }
    const files=input.files,file=files?.length===1?files[0]:undefined,metadata=file?ordinaryAttachmentInspectionMetadata(file):undefined;
    if(!file||!metadata||!current(picking)||input.files!==files||files?.length!==1||files[0]!==file||!identity(picking)){
      retire('Choose one supported ordinary UTF-8 text file up to 4 KiB. PDF, Word, HTML and binary files are not accepted here.');
      return;
    }
    publish(Object.freeze({phase:'selected' as const,binding:picking.binding,file,metadata}));
  };
  const visibleFile=(expected:Picked,row=label.current)=>{
    return !!row&&row===label.current&&row.isConnected&&row.textContent===fileLabel(expected.metadata)&&fileControlExposed(row);
  };
  const read=async(event:MouseEvent<HTMLButtonElement>,expected:Selection)=>{
    if(expected.phase!=='selected'||!trusted(event,reviewButton.current,reviewLabel)||!current(expected)||!visibleFile(expected)||!current(expected))return;
    const reading=Object.freeze({...expected,phase:'reading' as const});publish(reading);
    try{
      if(!current(reading)){retire(stale);return;}
      const bytes=await reading.file.arrayBuffer();
      if(!current(reading)){if(live.current===reading)retire(stale);return;}
      const checked=inspectWorkflowFileInput(bytes,reading.metadata.size,reading.binding.lease.parallel);
      if(!current(reading)){if(live.current===reading)retire(stale);return;}
      if(checked.ok===false){retire(checked.message);return;}
      const problem=reading.binding.lease.problem(checked.review.text);
      if(problem||!current(reading)){if(live.current===reading)retire(problem??stale);return;}
      publish(Object.freeze({...reading,phase:'reviewed' as const,review:checked.review}));
    }catch{if(live.current===reading)retire('Could not read the selected file locally.');}
  };
  const reviewIdentity=(receipt:ApplyReceipt)=>{
    const refs=()=>live.current===receipt.selection&&receipt.field===preview.current&&receipt.row===label.current&&receipt.button===applyButton.current;
    return refs()&&identity(receipt.selection)&&refs();
  };
  const reviewCurrent=(receipt:ApplyReceipt)=>{
    const {selection:expected,button,field,row}=receipt;
    const raw=()=>reviewIdentity(receipt)&&field.isConnected&&field.readOnly&&
      field.getAttribute('aria-label')===previewLabel&&field.value===expected.review.literal&&button.isConnected&&!button.disabled&&
      button.textContent===applyLabel&&visibleFile(expected,row)&&fileControlExposed(field)&&fileControlExposed(button);
    return current(expected)&&raw()&&current(expected)&&raw()&&reviewIdentity(receipt);
  };
  const captureApply=(event:MouseEvent<HTMLButtonElement>,expected:Reviewed)=>{
    activation.current=null;
    const field=preview.current,row=label.current;
    if(!field||!row||!trusted(event,applyButton.current,applyLabel))return;
    const receipt=Object.freeze({event:event.nativeEvent,selection:expected,button:event.currentTarget,field,row});
    if(reviewCurrent(receipt))activation.current=receipt;
  };
  const apply=(event:MouseEvent<HTMLButtonElement>,expected:Reviewed)=>{
    const accepted=activation.current;activation.current=null;
    if(!accepted||accepted.event!==event.nativeEvent||accepted.selection!==expected||accepted.button!==event.currentTarget||
      !trusted(event,applyButton.current,applyLabel)||!reviewCurrent(accepted))return;
    const applied=expected.binding.lease.apply(expected.review.text,()=>reviewCurrent(accepted),()=>reviewIdentity(accepted));
    if(live.current===expected)retire(applied?'Reviewed text added to the temporary workflow input. Nothing was run.':stale);
  };
  const displayed=selection&&live.current===selection?selection:null;
  return <section aria-label="Workflow input file" className="min-w-0 space-y-1">
    <input key={pickerIssue} ref={picker} type="file" accept={acceptedExtensions} aria-label="Select one workflow text file"
      className="hidden" disabled={!available} onChange={receive}/>
    <button ref={choose} type="button" className={buttonClass} disabled={!available}
      title="Pick one supported ordinary UTF-8 text file up to 4 KiB for an empty temporary workflow input"
      onClick={openPicker}>{chooseLabel}</button>
    {displayed&&displayed.phase==='choosing'&&<p role="status" className="text-[10px] text-text-tertiary">Choose a file or cancel the local picker.</p>}
    {displayed&&displayed.phase!=='choosing'&&<div className="space-y-1 rounded border border-border-subtle p-2">
      <p ref={label} className="break-words text-[10px] text-text-secondary">{fileLabel(displayed.metadata)}</p>
      {displayed.phase==='selected'&&<button ref={reviewButton} type="button" className={buttonClass}
        onClick={event=>void read(event,displayed)}>{reviewLabel}</button>}
      {displayed.phase==='reading'&&<p role="status" className="text-[10px]">Reading the selected file locally…</p>}
      {displayed.phase==='reviewed'&&<>
        <p className="text-[10px] text-text-tertiary">Review the complete decoded text. Keep the file label, preview and Apply button visible. Apply fills only the current empty Input text field; Run Now and its approvals are separate.</p>
        <textarea ref={preview} readOnly rows={3} aria-label={previewLabel} value={displayed.review.literal}
          className="nodrag nowheel w-full resize-y rounded border border-border-subtle bg-bg-primary p-1 text-[10px] font-mono"/>
        <button ref={applyButton} type="button" className={buttonClass}
          onClickCapture={event=>captureApply(event,displayed)} onClick={event=>apply(event,displayed)}>{applyLabel}</button>
      </>}
      <button type="button" className={buttonClass} onClick={event=>{if(event.nativeEvent.isTrusted)retire('File review discarded.');}}>Cancel workflow input file</button>
    </div>}
    {notice&&<p role="status" className="text-[10px] text-text-tertiary">{notice}</p>}
  </section>;
}
