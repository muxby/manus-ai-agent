import React, { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { Volume2 } from 'lucide-react';
import { LocalReadAloud, readAloudTextProblem } from './localReadAloud';
import { captureReadAloudAnswer } from './readAloudOwner';

interface ReadAloudControlProps {
  controller: LocalReadAloud;
  sessionId: string;
  message: { id: string; content: string; timestamp: number };
}

const button = 'inline-flex items-center gap-1 rounded border border-border-subtle px-2 py-1 text-xs text-text-primary hover:bg-hover-overlay disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-accent-purple';

export function ReadAloudControl({ controller, sessionId, message }: ReadAloudControlProps) {
  const row = useRef<HTMLSpanElement>(null);
  const voiceSelect = useRef<HTMLSelectElement>(null);
  const exactPreview = useRef<HTMLPreElement>(null);
  const owner = useRef(Symbol('read-aloud-row')).current;
  const snapshot = useSyncExternalStore(controller.subscribe, controller.snapshot, controller.snapshot);
  const open = snapshot.owner === owner;
  const active = open && (snapshot.status === 'starting' || snapshot.status === 'speaking');
  const problem = readAloudTextProblem(message.content);
  useLayoutEffect(() => () => controller.close(owner),
    [controller, owner, sessionId, message.id, message.content, message.timestamp]);
  const trusted = (event: React.SyntheticEvent<HTMLElement>) =>
    event.nativeEvent.isTrusted === true && event.currentTarget.isConnected &&
    row.current?.isConnected === true && row.current.contains(event.currentTarget);
  // A retained handler for the same row/voice must not approve a reopened
  // review. The exact rendered snapshot/receipt owns this user action.
  const rendered = () => controller.snapshot() === snapshot;
  const openReview = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (!trusted(event) || problem || !rendered()) return;
    const selected = captureReadAloudAnswer(sessionId, message.id, message.content, message.timestamp,
      () => row.current?.isConnected === true);
    if (selected && rendered()) controller.open(owner, selected.text, selected.current);
  };
  return <span ref={row} className="inline-flex flex-col items-start gap-1 normal-case tracking-normal">
    {!open && <button type="button" aria-label="Read aloud response" onClick={openReview} disabled={!!problem}
      title={problem ?? 'Read this answer aloud with a browser-reported local voice'}
      className="inline-flex items-center gap-1 rounded px-2 py-1 text-text-tertiary hover:text-text-secondary hover:bg-hover-overlay disabled:opacity-50">
      <Volume2 size={12}/> Read aloud
    </button>}
    {open && <span role="group" aria-label="Read aloud this answer"
      className="flex max-w-sm flex-col gap-2 rounded-lg border border-border-subtle bg-bg-primary p-2 text-xs font-normal text-text-secondary">
      <span>Choose a browser-reported local voice. Manus passes only this exact answer, including literal URLs and Markdown punctuation, to that voice. Do not play sensitive text unless you trust the system voice. Manus does not verify whether the operating system speech service stays offline. No cloud fallback is requested.</span>
      <pre ref={exactPreview} tabIndex={0} aria-label="Exact read aloud answer" dir="ltr"
        className="max-h-28 overflow-auto whitespace-pre-wrap break-all rounded border border-border-subtle p-1 text-left text-text-primary select-text">{message.content}</pre>
      <label className="flex flex-col gap-1">
        Local voice
        <select ref={voiceSelect} aria-label="Local voice for this response" value={snapshot.selected}
          disabled={active || snapshot.blocked || !snapshot.choices.length}
          onChange={(event) => {
            if (trusted(event) && rendered() && snapshot.receipt) controller.select(owner, snapshot.receipt, event.currentTarget.value);
          }}
          className="min-w-0 rounded border border-border-subtle bg-bg-secondary p-1 text-text-primary">
          <option value="">Choose a local voice</option>
          {snapshot.choices.map(voice => <option key={voice.uri} value={voice.uri}>{voice.name} ({voice.lang})</option>)}
        </select>
      </label>
      <span className="flex flex-wrap gap-1">
        <button type="button" className={button} disabled={active || snapshot.blocked} onClick={event => {
          if (trusted(event) && rendered() && snapshot.receipt) controller.refresh(owner, snapshot.receipt);
        }}>
          Refresh local voices
        </button>
        {active ? <button type="button" className={button} onClick={() => {
          if (snapshot.receipt) controller.stop(owner, snapshot.receipt);
        }}>Stop read aloud</button>
          : <button type="button" className={button} disabled={!snapshot.selected || snapshot.blocked}
              onClick={event => {
                if (trusted(event) && voiceSelect.current?.isConnected && voiceSelect.current.value === snapshot.selected &&
                    exactPreview.current?.isConnected && exactPreview.current.textContent === message.content &&
                    rendered() && snapshot.receipt)
                  controller.play(owner, snapshot.receipt);
              }}>Play this answer</button>}
        <button type="button" className={button} onClick={() => {
          if (snapshot.receipt) controller.close(owner, snapshot.receipt);
        }}>Close read aloud</button>
      </span>
      {snapshot.notice && <span role="status">{snapshot.notice}</span>}
    </span>}
  </span>;
}
