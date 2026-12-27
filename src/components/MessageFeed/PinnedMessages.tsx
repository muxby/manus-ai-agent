import React, { useState, useSyncExternalStore } from 'react';
import { Pin, ChevronRight, PinOff } from 'lucide-react';
import { MAX_SESSION_MESSAGE_PINS, pinnedSnippet, type PinnedMessage, type PinSnapshot, type SessionMessagePins } from './sessionMessagePins';

export type { PinnedMessage } from './sessionMessagePins';

export const PinnedMessages: React.FC<{
  controller: SessionMessagePins;
  owner: string | null;
}> = ({ controller, owner }) => {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.snapshot, controller.snapshot);
  const [isExpanded, setIsExpanded] = useState(false);
  if (!owner || owner !== snapshot.owner || !snapshot.pins.length) return null;
  const trusted = (event: React.MouseEvent<HTMLButtonElement>) =>
    event.nativeEvent.isTrusted === true && event.currentTarget.isConnected && controller.snapshot() === snapshot;
  return (
    <section aria-label="Temporary pinned messages" className="max-h-[25%] shrink-0 overflow-y-auto border-b border-border-subtle bg-bg-secondary/30">
      <button type="button" aria-expanded={isExpanded} onClick={() => setIsExpanded(!isExpanded)}
        className="w-full flex items-center gap-2 px-4 py-2.5 text-left hover:bg-bg-tertiary/30 transition-all">
        <Pin size={14} className="text-accent-purple shrink-0" />
        <span className="text-xs font-medium text-text-secondary">
          {snapshot.pins.length} of {MAX_SESSION_MESSAGE_PINS} temporary pins
        </span>
        <ChevronRight size={12} className={`text-text-tertiary transition-transform ml-auto ${isExpanded ? 'rotate-90' : ''}`} />
      </button>
      {isExpanded && (
        <div className="px-4 pb-3 space-y-2">
          <p className="text-[10px] text-text-tertiary">Only this open conversation. Leaving, hiding or reloading clears pins. Pinning does not change AI context.</p>
          {snapshot.pins.map((pinned, index) => (
            <div key={pinned.id} className="flex items-start gap-2 bg-bg-tertiary/50 border border-border-subtle rounded-lg p-2">
              <Pin size={12} className="text-accent-purple shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <div className="text-[10px] font-semibold text-accent-purple uppercase tracking-wider">
                  {pinned.role === 'user' ? 'You' : 'Assistant'}
                </div>
                <p className="text-xs text-text-secondary line-clamp-2 break-all" dir="auto">{pinnedSnippet(pinned)}</p>
              </div>
              <button type="button" aria-label={`Jump to pinned message ${index + 1}`}
                onClick={event => { if (trusted(event)) controller.requestJump(snapshot, pinned); }}
                className="rounded px-2 py-1 text-xs text-text-secondary hover:bg-hover-overlay focus-visible:outline-2 focus-visible:outline-accent-purple">Jump</button>
              <button type="button" aria-label={`Unpin pinned message ${index + 1}`}
                onClick={event => { if (trusted(event)) controller.unpin(snapshot, pinned); }}
                className="rounded p-1 text-text-tertiary hover:bg-hover-overlay hover:text-red-400 focus-visible:outline-2 focus-visible:outline-accent-purple"><PinOff size={12} /></button>
            </div>
          ))}
          {snapshot.notice && <p role="status" className="text-xs text-text-secondary">{snapshot.notice}</p>}
        </div>
      )}
    </section>
  );
};

export const PinMessageButton: React.FC<{
  isPinned: boolean;
  full: boolean;
  snapshot: PinSnapshot;
  controller: SessionMessagePins;
  owner: string;
  message: PinnedMessage;
  currentRow: (button: HTMLButtonElement) => boolean;
}> = ({ isPinned, full, snapshot, controller, owner, message, currentRow }) => (
  <button type="button"
    onClick={event => {
      if (event.nativeEvent.isTrusted === true && controller.snapshot() === snapshot &&
          event.currentTarget.isConnected && currentRow(event.currentTarget) && controller.snapshot() === snapshot)
        controller.toggle(snapshot, owner, message);
    }}
    aria-label={isPinned ? 'Unpin message' : 'Pin message'}
    aria-pressed={isPinned} disabled={full && !isPinned}
    className={`inline-flex items-center gap-1 rounded px-2 py-1 normal-case tracking-normal focus-visible:outline-2 focus-visible:outline-accent-purple disabled:opacity-50 ${isPinned
      ? 'text-accent-purple bg-accent-purple/10 hover:bg-accent-purple/20'
      : 'text-inherit hover:bg-hover-overlay'}`}
    title={isPinned ? 'Unpin message' : full ? 'Eight temporary pins maximum; unpin one first' : 'Pin this message temporarily'}
  >
    <Pin size={12} /> {isPinned ? 'Pinned' : 'Pin'}
  </button>
);

export default PinnedMessages;
