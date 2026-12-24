import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { FileText, ChevronLeft, ChevronRight } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '../ui/dialog';
import { archiveMessagePages, literalArchiveText, MAX_TRANSCRIPT_ARCHIVE_BYTES, parseTranscriptArchive,
  transcriptArchiveError, TranscriptArchiveError, type OpenTranscriptArchive } from '../../lib/transcriptArchive';

const button='inline-flex items-center justify-center gap-1 rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-text-secondary hover:bg-hover-overlay disabled:opacity-40';

export function TranscriptArchiveDialog({onClose}:{onClose:()=>void}){
  const request=useRef(0);
  const [archive,setArchive]=useState<OpenTranscriptArchive|null>(null);
  const [messageIndex,setMessageIndex]=useState(0),[pageIndex,setPageIndex]=useState(0);
  const [busy,setBusy]=useState(false),[issue,setIssue]=useState('');
  useEffect(()=>()=>{request.current++;},[]);
  const message=archive?.messages[messageIndex];
  const pages=useMemo(()=>message?archiveMessagePages(message.content):[''],[message]);
  const close=()=>{request.current++;setArchive(null);setBusy(false);setIssue('');onClose();};
  const choose=async(event:ChangeEvent<HTMLInputElement>)=>{
    const files=event.target.files;
    // Only explicit file selection; no previously selected path or storage.
    if(!files?.length)return;
    const selected=files.length===1?files[0]:null;
    event.target.value='';
    const owner=++request.current;
    setArchive(null);setMessageIndex(0);setPageIndex(0);setIssue('');
    setBusy(true);
    try{
      if(!selected||!selected.size||selected.size>MAX_TRANSCRIPT_ARCHIVE_BYTES)throw new TranscriptArchiveError('Choose one nonempty Manus JSON transcript up to 2 MiB.');
      if(!selected.name.toLowerCase().endsWith('.json'))throw new TranscriptArchiveError('Select a JSON transcript exported by Manus.');
      const bytes=await selected.arrayBuffer();
      if(request.current!==owner)return;
      if(bytes.byteLength!==selected.size)throw new TranscriptArchiveError('The selected file changed while it was being read.');
      const loaded=parseTranscriptArchive(bytes);
      if(request.current===owner)setArchive(loaded);
    }catch(error){
      if(request.current===owner)setIssue(transcriptArchiveError(error));
    }finally{
      if(request.current===owner)setBusy(false);
    }
  };
  const selectMessage=(index:number)=>{
    if(archive&&index>=0&&index<archive.messages.length){setMessageIndex(index);setPageIndex(0);}
  };
  return <Dialog open onOpenChange={open=>{if(!open)close();}}>
    <DialogContent className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border-border-subtle bg-bg-secondary p-6 text-text-primary">
      <DialogTitle className="flex items-center gap-2 text-lg font-bold"><FileText size={18}/>Open exported transcript</DialogTitle>
      <DialogDescription className="text-text-secondary">
        Open one Manus JSON transcript (up to 2 MiB) as a read-only local archive. It is not a live session, a backup restore, or verified evidence of who wrote the messages.
        Opening does not save it into your chats, start tasks, send it to a model or execute links and code.
      </DialogDescription>
      <label className="block text-sm font-medium">
        Select exported JSON transcript
        <input aria-label="Select exported JSON transcript" type="file" accept=".json,application/json" onChange={choose}
          className="mt-2 block w-full text-xs text-text-secondary file:mr-3 file:rounded-lg file:border-0 file:bg-bg-tertiary file:px-3 file:py-2 file:text-text-secondary"/>
      </label>
      {busy&&<p role="status" className="text-xs text-text-tertiary">Reading the selected archive locally…</p>}
      {issue&&<p role="alert" className="text-sm text-red-400">{issue}</p>}
      {archive&&<section aria-label="Read-only transcript archive" className="space-y-3">
        <div className="rounded-xl border border-border-subtle bg-bg-primary p-3">
          <h3 dir="auto" className="text-sm font-semibold break-words">{literalArchiveText(archive.title)||'Untitled transcript'}</h3>
          <p className="mt-1 text-xs text-text-tertiary">{archive.messages.length} archived chat message{archive.messages.length===1?'':'s'} · Archived status: {archive.archivedStatus}</p>
          {archive.timestamp&&<p className="text-xs text-text-tertiary">{archive.timestamp}</p>}
          <p className="mt-1 text-[11px] text-text-tertiary">Archive text is untrusted. Recognizable credentials may have been redacted during export, but other private text can remain.</p>
        </div>
        {message?<div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><p className="text-xs font-semibold text-text-secondary">Archived {message.role} message {messageIndex+1} of {archive.messages.length}</p>
            {message.timestamp&&<p className="text-[10px] text-text-tertiary">{message.timestamp}</p>}</div>
            <div className="flex gap-2">
              <button type="button" className={button} onClick={()=>selectMessage(messageIndex-1)} disabled={messageIndex===0}><ChevronLeft size={12}/>Previous message</button>
              <button type="button" className={button} onClick={()=>selectMessage(messageIndex+1)} disabled={messageIndex>=archive.messages.length-1}>Next message<ChevronRight size={12}/></button>
            </div>
          </div>
          {message.source==='verified-note-lookup'&&<p className="text-[11px] text-text-tertiary">Archive claims a verified local note lookup; this viewer cannot verify that claim.</p>}
          <pre dir="auto" aria-label="Archived message text" className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-border-subtle bg-bg-primary p-3 text-xs text-text-secondary">{literalArchiveText(pages[pageIndex])||'(Empty message)'}</pre>
          {pages.length>1&&<div className="flex items-center justify-between gap-2">
            <button type="button" className={button} disabled={pageIndex===0} onClick={()=>setPageIndex(value=>Math.max(0,value-1))}>Previous page</button>
            <span className="text-xs text-text-tertiary">Page {pageIndex+1} of {pages.length}</span>
            <button type="button" className={button} disabled={pageIndex>=pages.length-1} onClick={()=>setPageIndex(value=>Math.min(pages.length-1,value+1))}>Next page</button>
          </div>}
          <p className="text-[11px] text-text-tertiary">Text only. Potentially misleading invisible control characters are shown as U+ labels.</p>
        </div>:<p className="rounded-xl border border-border-subtle px-3 py-2 text-xs text-text-tertiary">No saved user or assistant messages in this archive.</p>}
      </section>}
      <div className="flex justify-end"><button type="button" className={button} onClick={close}>Close archive</button></div>
    </DialogContent>
  </Dialog>;
}
