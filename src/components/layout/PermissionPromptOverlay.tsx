


import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { permissionManager, PermissionRequest, PermissionResponse, PermissionScope } from '../../agent-core/security/permissions';
import { ShieldAlert } from 'lucide-react';
import { nextPermissionFocus } from './permissionFocus';
import { filePermissionPreview } from './filePermissionPreview';
import { WorkflowReviewTextPreview } from './WorkflowReviewTextPreview';
import { WorkflowSplitTextPreview } from './WorkflowSplitTextPreview';

interface PendingRequest {
   id: string;
   req: PermissionRequest;
   callback: (res: PermissionResponse) => void;
}

interface PermissionPromptOverlayProps {
  canStopTask: (signal?: AbortSignal) => boolean;
  onStopTask: (signal?: AbortSignal) => void;
  stopLabel?: (signal?: AbortSignal) => string;
}

function ParallelTextPreview({content,phase,requestId}:{content:string;phase:'first'|'second'|'join';requestId:string}) {
  const join=phase==='join';
  return <div className="mb-5 min-w-0 rounded-lg border border-border-subtle bg-bg-primary p-3">
    <p className="text-xs text-text-tertiary">{join?'Exact First and Second local results':'Exact local input for the '+(phase==='first'?'First':'Second')+' branch'}</p>
    <p id="permission-parallel-format" className="mt-1 text-xs text-text-tertiary">
      {join?'Read-only JSON object shows the two exact strings in order, including escaped invisible characters.':'Read-only JSON string notation preserves exact line breaks, whitespace and escaped invisible characters.'}
    </p>
    <textarea key={requestId} aria-label={join?'Exact parallel join inputs':'Exact parallel branch input'} aria-describedby="permission-parallel-format"
      readOnly tabIndex={0} rows={5} value={content} spellCheck={false} autoComplete="off" dir="ltr"
      className="my-2 block w-full max-h-40 resize-none overflow-auto whitespace-pre-wrap break-all rounded border border-border-subtle bg-transparent p-1 font-mono text-left text-xs text-text-primary focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent-purple" />
    <p className="text-xs text-text-tertiary">{join?'Allow once joins First, one LF, then Second. Deny or Stop returns no final text.':'Allow once approves this branch only. Neither local worker starts until both branch approvals are given.'} No text is sent to a model.</p>
  </div>;
}

function LineIterationPreview({content,phase,requestId,field}:{content:string;phase:'line'|'join';requestId:string;field:React.RefObject<HTMLTextAreaElement|null>}){
  const join=phase==='join';
  return <div className="mb-5 min-w-0 rounded-lg border border-border-subtle bg-bg-primary p-3">
    <p className="text-xs text-text-tertiary">{join?'Exact ordered normalized lines':'Exact nonblank line before Normalize whitespace'}</p>
    <p id="permission-iteration-format" className="mt-1 text-xs text-text-tertiary">{join?'Read-only JSON array shows every line in original nonblank line order.':'Read-only JSON string preserves exact whitespace and escaped invisibles.'}</p>
    <textarea ref={field} key={requestId} aria-label={join?'Exact line iteration join inputs':'Exact line iteration input'} aria-describedby="permission-iteration-format"
      readOnly tabIndex={0} rows={5} value={content} spellCheck={false} autoComplete="off" dir="ltr"
      className="my-2 block w-full max-h-40 resize-none overflow-auto whitespace-pre-wrap break-all rounded border border-border-subtle bg-transparent p-1 font-mono text-left text-xs text-text-primary focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent-purple" />
    <p className="text-xs text-text-tertiary">{join?'Allow once joins the exact normalized lines with one LF between lines. Deny or Stop returns no final result.':'Allow once approves this exact line only. Each later line and the ordered join need fresh approval.'} No text is sent to a model.</p>
  </div>;
}

function FileTextPreview({content,requestId}:{content:string;requestId:string}) {
  const preview=filePermissionPreview(content);
  return <>
    <p className="text-xs text-text-tertiary">Full text preview</p>
    <p id="permission-file-preview-format" className="mt-1 text-xs text-text-tertiary">
      {preview.format==='empty'?'Empty text file (0 bytes).':preview.format==='json-string'
        ?'Read-only JSON string notation preserves the exact carriage return and line feed positions. The file contents are unchanged.'
        :'Read-only exact text. Scroll to review the entire value.'}
    </p>
    <textarea key={requestId} aria-label="Exact file text preview" aria-describedby="permission-file-preview-format"
      readOnly tabIndex={0} rows={preview.rows} value={preview.value} spellCheck={false} autoComplete="off"
      className="my-2 block w-full max-h-40 resize-none overflow-auto whitespace-pre-wrap break-all rounded border border-border-subtle bg-transparent p-1 font-mono text-left text-xs text-text-primary focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent-purple" />
  </>;
}

export const PermissionPromptOverlay: React.FC<PermissionPromptOverlayProps> = ({ canStopTask, onStopTask, stopLabel }) => {
  const [requests, setRequests] = useState<PendingRequest[]>([]);

  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const lineIterationField=useRef<HTMLTextAreaElement>(null);
  const currentRequest = requests[0];
  const showing = currentRequest !== undefined;
  const requestId = currentRequest?.id;
  const pending = useRef(new Map<string, (response: PermissionResponse) => void>());

  useEffect(() => {
    const handleRequest = (req: PermissionRequest, callback: (response: PermissionResponse) => void) => {
      if (req.signal?.aborted) {
        callback({ granted: false, scope: 'once' });
        return;
      }
      const id = crypto.randomUUID();
      const settle = (response: PermissionResponse) => {
        if (!pending.current.delete(id)) return;
        req.signal?.removeEventListener('abort', abort);
        callback(response);
        setRequests(prev => prev.filter(request => request.id !== id));
      };
      const abort = () => settle({ granted: false, scope: 'once' });
      pending.current.set(id, settle);
      req.signal?.addEventListener('abort', abort, { once: true });
      setRequests(prev => [...prev, { id, req, callback: settle }]);
    };

    permissionManager.on('request', handleRequest);
    return () => {
      permissionManager.off('request', handleRequest);
      for (const settle of pending.current.values()) settle({ granted: false, scope: 'once' });
    };
  }, []);

  // One top-layer modal covers the entire pending queue. Save/restore focus
  // only at its lifetime boundaries, never between two successive approvals.
  useLayoutEffect(() => {
    if (!showing) return;
    const node = dialog.current;
    const previous = document.activeElement;
    return () => {
      if (node?.open) node.close();
      if (previous instanceof HTMLElement && previous.isConnected &&
          !previous.matches(':disabled') && !previous.closest('[inert]')) {
        previous.focus({preventScroll:true});
      }
    };
  }, [showing]);

  useLayoutEffect(() => {
    if (!currentRequest) return;
    const node = dialog.current;
    try {
      if (!node) throw Error('Dialog unavailable.');
      if (!node.open) node.showModal();
      if (!node.matches(':modal')) throw Error('Modal unavailable.');
      node.scrollTop = 0;
      // Never focus an Allow button automatically. Enter on this heading
      // does not grant permission; the user must select an actual control.
      const neutral=heading.current;
      if (!neutral) throw Error('Neutral focus unavailable.');
      neutral.focus({preventScroll:true});
      if (document.activeElement!==neutral) throw Error('Neutral focus unavailable.');
    } catch {
      // A failed host dialog cannot leave an invisible pending approval or
      // silently downgrade to a non-modal permission prompt.
      currentRequest.callback({granted:false,scope:'once'});
    }
  }, [requestId]);

  if (!currentRequest) return null;

  const handleRespond = (granted: boolean, scope: PermissionScope) => {
    currentRequest.callback({ granted, scope });
  };

  return (
    <dialog
      ref={dialog}
      role="dialog" aria-modal="true" aria-labelledby="permission-required-title" aria-describedby="permission-required-description"
      onCancel={event=>{event.preventDefault();handleRespond(false,'once');}}
      onClose={()=>{if (!dialog.current?.open) handleRespond(false,'once');}}
      onKeyDown={event=>{
        if (event.key==='Escape') {
          event.preventDefault();event.stopPropagation();
          if (!event.repeat && !event.nativeEvent.isComposing) handleRespond(false,'once');
          return;
        }
        if (event.key!=='Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
        // Native showModal makes the rest of the app inert. Explicit cycling
        // also keeps keyboard focus inside at the first/last control, including
        // the scrollable read-only preview.
        event.preventDefault();event.stopPropagation();
        const controls=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex="0"]'))
          .filter(node=>node.tabIndex>=0 && !node.closest('[hidden],[inert]') && node.getClientRects().length>0);
        const next=nextPermissionFocus(controls.findIndex(node=>node===document.activeElement),controls.length,event.shiftKey);
        if (next>=0) controls[next].focus(); else heading.current?.focus({preventScroll:true});
      }}
      className="fixed inset-0 m-auto bg-bg-secondary text-text-primary border border-border-subtle w-[calc(100vw_-_2rem)] max-w-md max-h-[calc(100dvh-2rem)] rounded-2xl overflow-y-auto shadow-2xl p-6 open:flex open:flex-col [&:not([open])]:hidden animate-in slide-in-from-bottom-4 backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
        <div className="flex items-center gap-3 text-amber-500 mb-4">
           <ShieldAlert size={28} />
           <h2 ref={heading} id="permission-required-title" tabIndex={-1} className="text-xl font-bold focus:outline-none">Permission Required</h2>
        </div>

        <p id="permission-required-description" className="text-text-secondary text-sm mb-6">
           Manus wants to <strong className="text-text-primary">{currentRequest.req.actionDescription}</strong> using the <span className="font-mono text-accent-purple">{currentRequest.req.toolName}</span> tool.
        </p>

        {currentRequest.req.preview?.kind === 'utility' && <div className="mb-5 min-w-0 rounded-lg border border-border-subtle bg-bg-primary p-3">
           <p className="text-xs text-text-tertiary">Exact input for this local tool</p>
           <pre tabIndex={0} aria-label="Exact utility input" dir="ltr" className="my-2 max-h-40 overflow-auto whitespace-pre-wrap break-all text-left text-xs text-text-primary">{currentRequest.req.preview.content}</pre>
           <p className="text-xs text-text-tertiary">If approved, the result is returned to the current task.</p>
        </div>}
        {currentRequest.req.preview?.kind === 'note' && <div className="mb-5 min-w-0 rounded-lg border border-border-subtle bg-bg-primary p-3">
           <p className="text-xs text-text-tertiary">Exact selected note text</p>
           <pre tabIndex={0} aria-label="Exact memory note text" className="my-2 max-h-40 overflow-auto whitespace-pre-wrap break-all text-xs text-text-primary">{currentRequest.req.preview.content}</pre>
           <p className="text-xs text-text-tertiary">The read is scoped to this task. Review the action above to see whether text will be sent to the local model. Text already shared cannot be recalled.</p>
        </div>}
        {currentRequest.req.preview?.kind === 'attachment' && <div className="mb-5 min-w-0 rounded-lg border border-border-subtle bg-bg-primary p-3">
           <p className="text-xs text-text-tertiary">Exact extracted attachment text</p>
           <pre tabIndex={0} aria-label="Exact extracted attachment text" dir="ltr" className="my-2 max-h-40 overflow-auto whitespace-pre-wrap break-all text-left text-xs text-text-primary">{currentRequest.req.preview.content}</pre>
           <p className="text-xs text-text-tertiary">Review the entire extracted value. Only this text, not the original markup, is sent if you allow it.</p>
        </div>}
        {currentRequest.req.preview?.kind === 'workflow-review' && <WorkflowReviewTextPreview content={currentRequest.req.preview.content} requestId={currentRequest.id} />}
        {currentRequest.req.preview?.kind === 'workflow-split' && <WorkflowSplitTextPreview content={currentRequest.req.preview.content} requestId={currentRequest.id} />}
        {currentRequest.req.preview?.kind === 'workflow-parallel' && <ParallelTextPreview content={currentRequest.req.preview.content} phase={currentRequest.req.preview.phase} requestId={currentRequest.id} />}
        {currentRequest.req.preview?.kind === 'workflow-line-iteration' && <LineIterationPreview content={currentRequest.req.preview.content} phase={currentRequest.req.preview.phase} requestId={currentRequest.id} field={lineIterationField} />}
        {currentRequest.req.preview && currentRequest.req.preview.kind !== 'utility' && currentRequest.req.preview.kind !== 'note' && currentRequest.req.preview.kind !== 'attachment' && currentRequest.req.preview.kind !== 'workflow-review' && currentRequest.req.preview.kind !== 'workflow-split' && currentRequest.req.preview.kind !== 'workflow-parallel' && currentRequest.req.preview.kind !== 'workflow-line-iteration' && <div className="mb-5 rounded-lg border border-border-subtle bg-bg-primary p-3">
           <p className="text-xs text-text-tertiary">Exact destination</p>
           <p className="mb-2 break-all font-mono text-sm text-text-primary">{currentRequest.req.preview.target}</p>
           <FileTextPreview content={currentRequest.req.preview.content} requestId={currentRequest.id} />
           <p className="text-xs text-text-tertiary">{currentRequest.req.preview.followup}</p>
        </div>}
        <div className="grid grid-cols-1 gap-3">
           {!currentRequest.req.onceOnly && currentRequest.req.preview?.kind!=='workflow-line-iteration' && <>
           <button
             type="button"
             onClick={() => handleRespond(true, 'always')}
             className="w-full text-left p-3 rounded-lg border border-border-subtle bg-bg-primary hover:border-accent-purple hover:bg-accent-purple/10 flex flex-col transition-colors"
           >
              <span className="font-bold text-sm">Allow always</span>
              <span className="text-xs text-text-tertiary">Remember until this app run ends or you revoke it</span>
           </button>
           <button
             type="button"
             onClick={() => handleRespond(true, 'session')}
             className="w-full text-left p-3 rounded-lg border border-border-subtle bg-bg-primary hover:border-accent-purple hover:bg-accent-purple/10 flex flex-col transition-colors"
           >
              <span className="font-bold text-sm">Allow this session</span>
              <span className="text-xs text-text-tertiary">Grant until you close the app</span>
           </button>
           </>}
           <button
             type="button"
             onClick={event => {
               const preview=currentRequest.req.preview;
               if(preview?.kind==='workflow-line-iteration'){
                 if(!event.nativeEvent.isTrusted)return;
                 const node=dialog.current,field=lineIterationField.current,button=event.currentTarget;
                 let exact=false;
                 try{exact=!!node?.open&&node.matches(':modal')&&button.isConnected&&node.contains(button)&&!!field?.isConnected&&node.contains(field)&&field.readOnly&&field.value===preview.content;}catch{/* Refuse an unreadable preview. */}
                 // A reentrant abort or replaced prompt cannot grant the old operation.
                 if(!exact||currentRequest.req.signal?.aborted||!pending.current.has(currentRequest.id)||node!==dialog.current||field!==lineIterationField.current){
                   handleRespond(false,'once');return;
                 }
               }
               handleRespond(true,'once');
             }}
             className="w-full text-left p-3 rounded-lg border border-border-subtle bg-bg-primary hover:border-accent-purple hover:bg-accent-purple/10 flex flex-col transition-colors"
           >
              <span className="font-bold text-sm">Allow once</span>
              <span className="text-xs text-text-tertiary">Ask again next time</span>
           </button>
           <button
             type="button"
             onClick={() => handleRespond(false, 'once')}
             className="w-full text-left p-3 rounded-lg border border-red-500/50 bg-red-500/10 hover:border-red-500 hover:bg-red-500/20 flex flex-col transition-colors mt-2"
           >
              <span className="font-bold text-red-500 text-sm">Deny</span>
              <span className="text-xs text-red-500/70">Block this action</span>
           </button>
           {canStopTask(currentRequest.req.signal) && (
             <button
               type="button"
               onClick={() => onStopTask(currentRequest.req.signal)}
               className="w-full text-left p-3 rounded-lg border border-border-subtle bg-bg-primary hover:bg-bg-tertiary transition-colors flex flex-col"
             >
               <span className="font-bold text-sm">{stopLabel?.(currentRequest.req.signal) ?? 'Stop task'}</span>
               <span className="text-xs text-text-tertiary">Cancel the run without granting access</span>
             </button>
           )}
        </div>
        <p className="mt-4 text-xs text-text-tertiary">Esc denies this request. Select an action to continue.</p>
    </dialog>
  );
};

