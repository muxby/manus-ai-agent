import React, { useState } from 'react';
import { Popover, PopoverTrigger, PopoverContent } from '../ui/popover';
import { ShieldAlert, Trash2, X } from 'lucide-react';
import { useApprovalStore } from '../../store/useApprovalStore';
import { isResolvedLegacyRecord, legacyApprovalRows } from '../../lib/legacyApprovalHistory';

export const ApprovalCenter: React.FC = () => {
  const [open, setOpen] = useState(false);
  const { requests, clearResolved } = useApprovalStore();
  const rows = legacyApprovalRows(requests);
  const storedCount = Array.isArray(requests) ? requests.length : 0;
  const canClear = Array.isArray(requests) && requests.some(isResolvedLegacyRecord);

  return (
    <Popover open={open} onOpenChange={setOpen} modal={false}>
      <PopoverTrigger asChild>
        <button type="button" aria-label="Approval Center" title="Approval Center"
          className="relative flex h-8 w-8 items-center justify-center rounded-md text-text-tertiary transition-colors hover:bg-hover-overlay hover:text-text-primary">
          <ShieldAlert size={16} aria-hidden="true" />
        </button>
      </PopoverTrigger>

      <PopoverContent align="end" sideOffset={8} collisionPadding={8} aria-label="Approval Center"
        className="z-[60] w-[360px] max-w-[calc(100vw-16px)] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto rounded-xl border-border-subtle bg-bg-primary p-0 text-text-primary shadow-2xl shadow-black/40">
        <div className="flex items-center justify-between gap-3 border-b border-border-subtle p-3">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-text-primary">Approval Center</div>
            <div className="text-[11px] text-text-tertiary">Legacy history only</div>
          </div>
          <div className="ml-auto flex items-center gap-1">
            <button onClick={clearResolved} disabled={!canClear} type="button" title="Clear recorded terminal history only"
              className="flex items-center gap-1.5 rounded-lg border border-border-subtle px-2 py-1 text-[11px] text-text-tertiary hover:bg-bg-tertiary disabled:cursor-not-allowed disabled:opacity-40">
              <Trash2 size={12} aria-hidden="true" /> Clear Resolved
            </button>
            <button onClick={() => setOpen(false)} type="button" aria-label="Close approval center" title="Close approval center"
              className="p-1.5 hover:bg-bg-tertiary rounded-lg text-text-tertiary hover:text-text-secondary">
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
        <p className="p-3 text-xs leading-5 text-text-tertiary border-b border-border-subtle">
          Live tool requests use the Permission Required dialog. These old records are unverified history, not active approvals; no action can be granted or denied here.
        </p>
        {storedCount > rows.length && <p className="px-3 py-2 text-[10px] text-text-tertiary">Showing {rows.length} recent entries from {storedCount} stored records.</p>}
        <div className="max-h-[360px] overflow-y-auto">
          {rows.length === 0 ? (
            <div className="p-4 text-sm text-text-tertiary">No legacy breakpoint records.</div>
          ) : (
            <ul aria-label="Legacy breakpoint history">
              {rows.map((row,index) => (
                <li key={index} className="border-b border-border-subtle p-3 last:border-b-0">
                  <span className="text-xs font-semibold text-text-secondary">{row.kind}</span>
                  <p className="mt-1 text-xs text-text-tertiary">{row.status}</p>
                  <p className="mt-2 text-[10px] text-text-tertiary">
                    {row.timestamp ? new Date(row.timestamp).toLocaleString() : 'Time not recorded'}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
};
