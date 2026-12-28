import {useLayoutEffect,useRef,useState,type MouseEvent,type ClipboardEvent} from 'react';
import {boundedMcpTransfer,commitLocalMcpTransfer,discardLocalMcpTransfer,exportLocalMcpTransfer,
  MCP_TRANSFER_LIMIT,prepareLocalMcpTransfer,type McpImportReview} from '../../lib/localMcpTransfer';
import type {LocalMcpInventory} from '../../lib/localMcpInventory';

const button='inline-flex rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-1.5 text-xs font-semibold text-text-secondary hover:text-text-primary disabled:opacity-40';
const field='w-full resize-y rounded-lg border border-border-subtle bg-bg-primary p-2 font-mono text-xs text-text-primary';
export type McpTransferOwner=Readonly<{observed:LocalMcpInventory;sessionId:string|null;controller:AbortController}>;
type Stage=Readonly<{input:HTMLTextAreaElement;source:string}>;
type Prepared=Readonly<{stage:Stage;review:McpImportReview}>;
const stale='The endpoint transfer or saved inventory changed. Reopen the transfer to review again.';
const tooLarge='Paste a complete backup no larger than 20 KiB. Nothing was accepted.';

export function McpEndpointTransfer({owner,current,onClose,onSaved}:{
  owner:McpTransferOwner;current:()=>boolean;onClose:()=>void;
  onSaved:(inventory:LocalMcpInventory,added:number)=>void;
}){
  const [mode,setMode]=useState<'export'|'import'>('export'),modeRef=useRef<'export'|'import'>('export');
  const [payload,setPayload]=useState(''),[source,setSource]=useState(''),sourceRef=useRef('');
  const [prepared,setPrepared]=useState<Prepared|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [blocked,setBlocked]=useState(false),blockedRef=useRef(false);
  const root=useRef<HTMLElement>(null),exportField=useRef<HTMLTextAreaElement>(null),importField=useRef<HTMLTextAreaElement>(null);
  const preview=useRef<HTMLPreElement>(null),reviewButton=useRef<HTMLButtonElement>(null),confirmButton=useRef<HTMLButtonElement>(null);
  const active=useRef(false),stageRef=useRef<Stage|null>(null),reviewRef=useRef<Prepared|null>(null);
  const committing=useRef(false);
  function retirePreview(update=true){
    const old=reviewRef.current;reviewRef.current=null;stageRef.current=null;
    if(old)discardLocalMcpTransfer(old.review);
    if(update)setPrepared(null);
  }
  useLayoutEffect(()=>{
    active.current=true;
    const retire=()=>{active.current=false;retirePreview(false);};
    owner.controller.signal.addEventListener('abort',retire,{once:true});
    return ()=>{retire();owner.controller.signal.removeEventListener('abort',retire);};
  },[owner]);
  function owned(){
    const host=root.current;
    const exact=()=>active.current&&!owner.controller.signal.aborted&&!document.hidden&&root.current===host;
    try{return Boolean(host&&host.isConnected&&exact()&&current()===true&&exact());}
    catch{return false;}
  }
  function trusted(e:MouseEvent<HTMLButtonElement>){
    return e.nativeEvent.isTrusted&&e.currentTarget.isConnected&&root.current?.contains(e.currentTarget)===true&&owned();
  }
  function explain(problem:unknown){
    // Expected errors contain fixed public messages only. Do not reflect
    // pasted content, raw saved storage or host exception details.
    const allowed=[
      stale,tooLarge,
      'Choose an unambiguous version 1 MCP endpoint JSON backup with only exact labels and loopback addresses.',
      'This inventory contains a legacy or unsupported entry. Remove it explicitly before exporting a portable backup. No entries were changed.',
      'Saved endpoints or the transfer review changed. Reopen and review again; nothing was saved.',
      'Saved MCP metadata is ambiguous or noncanonical. Review it with the existing endpoint controls before transferring.',
      'The backup contains duplicate endpoints. No settings were saved.',
      'An endpoint has a different saved label. No settings were saved.',
      'The merged inventory would exceed the local endpoint limit. No settings were saved.',
      'There are no new endpoints to save.',
      'The endpoint transfer review changed. No settings were saved.',
      'Saved MCP endpoints could not be read. Existing storage was not changed.',
      'Local MCP settings storage is unavailable. Existing settings were not changed.',
      'Saved MCP endpoints changed. Review the latest list before trying again.',
      'MCP settings exceed the local storage limit.',
      'Could not save MCP settings. No changes were saved.',
    ];
    try{return problem instanceof Error&&allowed.includes(problem.message)?problem.message:
      'Could not transfer MCP endpoint metadata. Inspect the saved list before retrying.';}
    catch{return 'Could not transfer MCP endpoint metadata. Inspect the saved list before retrying.';}
  }
  function switchMode(next:typeof mode,e:MouseEvent<HTMLButtonElement>){
    if(!trusted(e)||committing.current)return;
    retirePreview();modeRef.current=next;setMode(next);sourceRef.current='';setSource('');blockedRef.current=false;setBlocked(false);
    setPayload('');setError('');setNotice('');
  }
  function loadExport(e:MouseEvent<HTMLButtonElement>){
    if(!trusted(e)||modeRef.current!=='export')return;
    setPayload('');setError('');setNotice('');
    try{
      const exact=exportLocalMcpTransfer(localStorage,owner.observed,()=>owned()&&modeRef.current==='export');
      if(owned()&&modeRef.current==='export')setPayload(exact);
    }catch(problem){if(owned())setError(explain(problem));}
  }
  function selectExport(e:MouseEvent<HTMLButtonElement>){
    if(!trusted(e)||modeRef.current!=='export'||!payload)return;
    const node=exportField.current,host=root.current;
    const identity=()=>modeRef.current==='export'&&root.current===host&&exportField.current===node;
    const live=()=>Boolean(node&&host&&identity()&&node.readOnly&&node.isConnected&&host.contains(node)&&
      node.value===payload&&owned()&&node.readOnly&&node.isConnected&&host.contains(node)&&node.value===payload&&identity());
    try{
      const currentExport=exportLocalMcpTransfer(localStorage,owner.observed,live);
      if(!node||currentExport!==payload||!live())throw Error(stale);
      node.focus({preventScroll:true});
      if(!live())return;
      node.select();
      if(live())setNotice('Backup text selected. Copy and save it to a location you choose.');
    }catch(problem){if(owned()&&modeRef.current==='export'){setPayload('');setError(explain(problem));}}
  }
  function edit(value:string){
    retirePreview();setNotice('');setError('');
    if(!boundedMcpTransfer(value)){blockedRef.current=true;setBlocked(true);setError(tooLarge);return;}
    blockedRef.current=false;setBlocked(false);sourceRef.current=value;setSource(value);
  }
  function paste(event:ClipboardEvent<HTMLTextAreaElement>){
    const node=event.currentTarget, incoming=event.clipboardData.getData('text/plain');
    // Explicitly refuse, rather than let a maxLength field silently cut the
    // pasted backup down to a possibly valid prefix.
    if(!liveInput(node,root.current)||!boundedMcpTransfer(node.value)||!boundedMcpTransfer(incoming)||
      !boundedMcpTransfer(node.value.slice(0,node.selectionStart)+incoming+node.value.slice(node.selectionEnd))){
      event.preventDefault();retirePreview();blockedRef.current=true;setBlocked(true);setError(tooLarge);
    }
  }
  function liveInput(node:HTMLTextAreaElement,host:HTMLElement|null){
    const exact=()=>modeRef.current==='import'&&root.current===host&&importField.current===node;
    try{return Boolean(host&&exact()&&node.isConnected&&host.contains(node)&&owned()&&
      node.isConnected&&host.contains(node)&&exact());}
    catch{return false;}
  }
  function stageCurrent(stage:Stage){
    const host=root.current,node=stage.input;
    const exact=()=>stageRef.current===stage&&!blockedRef.current&&modeRef.current==='import'&&
      importField.current===node&&root.current===host&&sourceRef.current===stage.source;
    try{return Boolean(host&&exact()&&node.value===stage.source&&liveInput(node,host)&&node.value===stage.source&&exact());}
    catch{return false;}
  }
  function reviewImport(e:MouseEvent<HTMLButtonElement>){
    if(!trusted(e)||e.currentTarget!==reviewButton.current||modeRef.current!=='import'||blockedRef.current||committing.current)return;
    retirePreview();setError('');setNotice('');
    const input=importField.current;
    if(!input||input.value!==sourceRef.current)return;
    const stage=Object.freeze({input,source:sourceRef.current});
    stageRef.current=stage;
    let review:McpImportReview|undefined;
    try{
      review=prepareLocalMcpTransfer(localStorage,owner.observed,stage.source,()=>stageCurrent(stage));
      if(!stageCurrent(stage)){discardLocalMcpTransfer(review);return;}
      const exact=Object.freeze({stage,review});reviewRef.current=exact;setPrepared(exact);
    }catch(problem){
      if(stageRef.current===stage){retirePreview();if(owned())setError(explain(problem));}
    }
  }
  function exactPrepared(exact:Prepared){
    const node=preview.current,host=root.current;
    const identity=()=>reviewRef.current===exact&&preview.current===node&&root.current===host&&stageRef.current===exact.stage;
    try{return Boolean(node&&host&&identity()&&stageCurrent(exact.stage)&&node.isConnected&&
      host.contains(node)&&node.textContent===exact.review.preview&&stageCurrent(exact.stage)&&
      node.isConnected&&host.contains(node)&&node.textContent===exact.review.preview&&identity());}
    catch{return false;}
  }
  function confirm(e:MouseEvent<HTMLButtonElement>,exact:Prepared){
    if(!trusted(e)||e.currentTarget!==confirmButton.current||reviewRef.current!==exact||committing.current||!exact.review.additions.length)return;
    committing.current=true;setError('');setNotice('');
    try{
      // Commit consumes the plan and rechecks this exact visible receipt
      // after the final storage read, immediately before the single write.
      if(!exactPrepared(exact))throw Error(stale);
      const next=commitLocalMcpTransfer(localStorage,exact.review,exact.stage.source,()=>committing.current&&exactPrepared(exact));
      if(owned())onSaved(next,exact.review.additions.length);
    }catch(problem){if(owned())setError(explain(problem));}
    finally{retirePreview();committing.current=false;}
  }

  return <section ref={root} aria-label="MCP endpoint inventory transfer" className="space-y-3 rounded-xl border border-border-subtle bg-bg-secondary p-4 text-xs text-text-secondary">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold text-text-primary">Transfer local endpoint inventory</h3>
      <button type="button" className={button} onClick={e=>{if(trusted(e)&&!committing.current)onClose();}}>Close endpoint transfer</button>
    </div>
    <p>Only local server labels and exact loopback addresses. No credentials, tool contracts, arguments, results or permissions. Nothing is contacted, installed or executed. Review labels and addresses before sharing.</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" aria-pressed={mode==='export'} className={button} onClick={e=>switchMode('export',e)}>Export endpoints JSON</button>
      <button type="button" aria-pressed={mode==='import'} className={button} onClick={e=>switchMode('import',e)}>Import endpoints JSON</button>
    </div>
    {mode==='export'?<>
      <button type="button" className={button} onClick={loadExport}>Review endpoint backup JSON</button>
      {payload&&<><textarea ref={exportField} aria-label="Endpoint backup JSON" readOnly spellCheck={false} value={payload} rows={8} className={field}/>
        <p>Copy the reviewed JSON to a private file or location you choose. Manus does not write a file or share it automatically.</p>
        <button type="button" className={button} onClick={selectExport}>Select backup JSON to copy</button></>}
    </>:<>
      <p>Paste one version 1 backup (20 KiB maximum). Exact duplicate saved endpoints are skipped; conflicting labels, invalid addresses and oversized merges are refused. Existing legacy metadata stays unchanged.</p>
      <textarea ref={importField} aria-label="Paste endpoint backup JSON" value={source} spellCheck={false} rows={7} onPaste={paste}
        onChange={e=>{if(liveInput(e.currentTarget,root.current))edit(e.currentTarget.value);}} className={field}/>
      <button ref={reviewButton} type="button" disabled={blocked||!source.trim()||!!prepared} className={button} onClick={reviewImport}>Review endpoint import</button>
      {prepared&&<div className="space-y-2 rounded border border-border-subtle p-2">
        <h4 className="font-semibold text-text-primary">Exact merge preview · not saved</h4>
        <p>{prepared.review.additions.length} new · {prepared.review.identical.length} identical saved endpoints</p>
        <pre ref={preview} aria-label="Exact endpoint merge preview" className="max-h-60 overflow-auto whitespace-pre-wrap break-all rounded bg-bg-primary p-2 font-mono">{prepared.review.preview}</pre>
        <div className="flex flex-wrap gap-2">
          <button ref={confirmButton} type="button" className={button} disabled={!prepared.review.additions.length} onClick={e=>confirm(e,prepared)}>Add new MCP endpoints</button>
          <button type="button" className={button} onClick={e=>{if(trusted(e)){retirePreview();setNotice('Import preview discarded. Nothing saved.');}}}>Discard endpoint preview</button>
        </div>
      </div>}
    </>}
    {error&&<p role="alert" className="text-xs text-red-400">{error}</p>}
    {notice&&<p role="status" className="text-xs text-text-tertiary">{notice}</p>}
  </section>;
}
