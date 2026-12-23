


import React, { useEffect, useRef, useState } from 'react';
import { permissionManager, PermissionRequest, PermissionResponse, PermissionScope } from '../../agent-core/security/permissions';
import { ShieldAlert } from 'lucide-react';

interface PendingRequest {
   id: string;
   req: PermissionRequest;
   callback: (res: PermissionResponse) => void;
}

interface PermissionPromptOverlayProps {
  canStopTask: (signal?: AbortSignal) => boolean;
  onStopTask: (signal?: AbortSignal) => void;
}

export const PermissionPromptOverlay: React.FC<PermissionPromptOverlayProps> = ({ canStopTask, onStopTask }) => {
  const [requests, setRequests] = useState<PendingRequest[]>([]);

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

  if (requests.length === 0) return null;

  const currentRequest = requests[0];

  const handleRespond = (granted: boolean, scope: PermissionScope) => {
    currentRequest.callback({ granted, scope });
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div
        role="dialog" aria-modal="true" aria-labelledby="permission-required-title"
        className="bg-bg-secondary border border-border-subtle w-full max-w-md max-h-[calc(100dvh-2rem)] rounded-2xl overflow-y-auto shadow-2xl flex flex-col p-6 animate-in slide-in-from-bottom-4"
      >
        <div className="flex items-center gap-3 text-amber-500 mb-4">
           <ShieldAlert size={28} />
           <h2 id="permission-required-title" className="text-xl font-bold">Permission Required</h2>
        </div>

        <p className="text-text-secondary text-sm mb-6">
           Manus wants to <strong className="text-text-primary">{currentRequest.req.actionDescription}</strong> using the <span className="font-mono text-accent-purple">{currentRequest.req.toolName}</span> tool.
        </p>

        {currentRequest.req.preview?.kind === 'utility' && <div className="mb-5 min-w-0 rounded-lg border border-border-subtle bg-bg-primary p-3">
           <p className="text-xs text-text-tertiary">Exact input for this local tool</p>
           <pre aria-label="Exact utility input" dir="ltr" className="my-2 max-h-40 overflow-auto whitespace-pre-wrap break-all text-left text-xs text-text-primary">{currentRequest.req.preview.content}</pre>
           <p className="text-xs text-text-tertiary">If approved, the result is returned to the current task.</p>
        </div>}
        {currentRequest.req.preview?.kind === 'note' && <div className="mb-5 min-w-0 rounded-lg border border-border-subtle bg-bg-primary p-3">
           <p className="text-xs text-text-tertiary">Exact selected note text</p>
           <pre aria-label="Exact memory note text" className="my-2 max-h-40 overflow-auto whitespace-pre-wrap break-all text-xs text-text-primary">{currentRequest.req.preview.content}</pre>
           <p className="text-xs text-text-tertiary">The local model may use this text only in this task. Text already shared cannot be recalled.</p>
        </div>}
        {currentRequest.req.preview && currentRequest.req.preview.kind !== 'utility' && currentRequest.req.preview.kind !== 'note' && <div className="mb-5 rounded-lg border border-border-subtle bg-bg-primary p-3">
           <p className="text-xs text-text-tertiary">Exact destination</p>
           <p className="mb-2 break-all font-mono text-sm text-text-primary">{currentRequest.req.preview.target}</p>
           <p className="text-xs text-text-tertiary">Full text preview</p>
           <pre className="my-2 max-h-40 overflow-auto whitespace-pre-wrap break-all text-xs text-text-primary">
             {currentRequest.req.preview.content || '[empty text file]'}
           </pre>
           <p className="text-xs text-text-tertiary">{currentRequest.req.preview.followup}</p>
        </div>}
        <div className="grid grid-cols-1 gap-3">
           {!currentRequest.req.onceOnly && <>
           <button
             onClick={() => handleRespond(true, 'always')}
             className="w-full text-left p-3 rounded-lg border border-border-subtle bg-bg-primary hover:border-accent-purple hover:bg-accent-purple/10 flex flex-col transition-colors"
           >
              <span className="font-bold text-sm">Allow always</span>
              <span className="text-xs text-text-tertiary">Grant permission permanently</span>
           </button>
           <button
             onClick={() => handleRespond(true, 'session')}
             className="w-full text-left p-3 rounded-lg border border-border-subtle bg-bg-primary hover:border-accent-purple hover:bg-accent-purple/10 flex flex-col transition-colors"
           >
              <span className="font-bold text-sm">Allow this session</span>
              <span className="text-xs text-text-tertiary">Grant until you close the app</span>
           </button>
           </>}
           <button
             onClick={() => handleRespond(true, 'once')}
             className="w-full text-left p-3 rounded-lg border border-border-subtle bg-bg-primary hover:border-accent-purple hover:bg-accent-purple/10 flex flex-col transition-colors"
           >
              <span className="font-bold text-sm">Allow once</span>
              <span className="text-xs text-text-tertiary">Ask again next time</span>
           </button>
           <button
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
               <span className="font-bold text-sm">Stop task</span>
               <span className="text-xs text-text-tertiary">Cancel the run without granting access</span>
             </button>
           )}
        </div>
      </div>
    </div>
  );
};

