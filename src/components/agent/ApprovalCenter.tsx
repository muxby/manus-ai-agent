import React, { useState } from 'react';
import { Popover, PopoverTrigger, PopoverContent } from '../ui/popover';
import { CheckCircle2, ShieldAlert, Trash2, X, XCircle } from 'lucide-react';
import { useApprovalStore, ApprovalStatus } from '../../store/useApprovalStore';
import { invoke } from '../../lib/tauri';

export const ApprovalCenter: React.FC = () => {
  const [open, setOpen] = useState(false);
  const { requests, resolveRequest, clearResolved } = useApprovalStore();
  const pendingRequests = requests.filter((request) => request.status === 'pending');
  const visibleRequests = requests.slice(0, 8);

  const resolve = async (id: string, status: Extract<ApprovalStatus, 'approved' | 'denied'>) => {
    resolveRequest(id, status);
    try {
      await invoke('agent_resolve_breakpoint', { id, approved: status === 'approved' });
    } catch {
      // Browser preview mode may not have a backend breakpoint resolver.
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen} modal={false}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Approval Center"
          className={`relative flex h-8 w-8 items-center justify-center rounded-md text-text-tertiary transition-colors hover:bg-hover-overlay hover:text-text-primary ${
            pendingRequests.length > 0 ? 'text-amber-300' : ''
          }`}
          title="Approval Center"
        >
          <ShieldAlert size={16} />
          {pendingRequests.length > 0 && (
            <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-300 px-1 text-[10px] font-bold text-bg-primary">
              {pendingRequests.length}
            </span>
          )}
        </button>
      </PopoverTrigger>

      <PopoverContent align="end" sideOffset={8} collisionPadding={8} aria-label="Approval Center"
        className="z-40 w-[360px] max-w-[calc(100vw-16px)] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto rounded-xl border-border-subtle bg-bg-primary p-0 text-text-primary shadow-2xl shadow-black/40">
        <div className="flex items-center justify-between gap-3 border-b border-border-subtle p-3">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-text-primary">Approval Center</div>
            <div className="text-[11px] text-text-tertiary">{pendingRequests.length} pending request{pendingRequests.length === 1 ? '' : 's'}</div>
          </div>
          <div className="ml-auto flex items-center gap-1">
            <button
              onClick={clearResolved}
              disabled={requests.every((request) => request.status === 'pending')}
              className="flex items-center gap-1.5 rounded-lg border border-border-subtle px-2 py-1 text-[11px] text-text-tertiary hover:bg-bg-tertiary disabled:cursor-not-allowed disabled:opacity-40"
              type="button"
            >
              <Trash2 size={12} />
              Clear Resolved
            </button>
            <button onClick={() => setOpen(false)} type="button" aria-label="Close approval center" title="Close approval center"
              className="p-1.5 hover:bg-bg-tertiary rounded-lg text-text-tertiary hover:text-text-secondary">
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="max-h-[360px] overflow-y-auto">
          {visibleRequests.length === 0 ? (
            <div className="p-4 text-sm text-text-tertiary">No approval requests captured.</div>
          ) : (
            visibleRequests.map((request) => (
              <div key={request.id} className="border-b border-border-subtle p-3 last:border-b-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-text-secondary">
                    {request.breakpointType || 'Restricted action'}
                  </span>
                  <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wider ${
                    request.status === 'pending'
                      ? 'border-amber-300/30 text-amber-300'
                      : request.status === 'approved'
                        ? 'border-accent-teal/30 text-accent-teal'
                        : 'border-red-400/30 text-red-400'
                  }`}>
                    {request.status}
                  </span>
                </div>
                <p className="mt-2 line-clamp-3 text-xs leading-5 text-text-tertiary">
                  {request.actionDescription}
                </p>
                <div className="mt-2 text-[10px] text-text-tertiary">
                  {new Date(request.createdAt).toLocaleString()}
                </div>

                {request.status === 'pending' && (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      onClick={() => resolve(request.id, 'denied')}
                      className="flex items-center justify-center gap-1.5 rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-semibold text-text-tertiary hover:border-red-400/40 hover:text-red-300"
                      type="button"
                    >
                      <XCircle size={13} />
                      Deny
                    </button>
                    <button
                      onClick={() => resolve(request.id, 'approved')}
                      className="flex items-center justify-center gap-1.5 rounded-lg bg-accent-teal px-3 py-1.5 text-xs font-semibold text-bg-primary hover:opacity-90"
                      type="button"
                    >
                      <CheckCircle2 size={13} />
                      Approve
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
};
