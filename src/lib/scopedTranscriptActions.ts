import { composerDrafts, type ComposerDraftScope } from './composerDrafts';
import { useAgentStore } from '../store/useAgentStore';
import { useTranscriptStore } from '../store/useTranscriptStore';
import { snapshotTranscript } from './sessionTranscriptExport';

// A selection epoch is stronger than a session ID: A -> B -> A does not
// restore authority to a callback from the earlier opening of A.
export function ownsWorkspaceCopy(scope: ComposerDraftScope): boolean {
  if (!composerDrafts.isCurrent(scope)) return false;
  const state = useAgentStore.getState();
  return state.view === 'workspace' && state.currentSessionId === scope.owner
    && (scope.owner === null || state.sessions.filter(s => s.id === scope.owner).length === 1);
}

export function captureCurrentTranscript(scope: ComposerDraftScope, renderedSessionId: string | null | undefined) {
  if (!renderedSessionId || renderedSessionId !== scope.owner || !ownsWorkspaceCopy(scope)) return;
  const session = useAgentStore.getState().sessions.find(item => item.id === renderedSessionId);
  if (!session) return;
  const messages = useTranscriptStore.getState().messagesBySession;
  const data = snapshotTranscript(session, Object.hasOwn(messages, session.id) ? messages[session.id] : []);
  const isCurrent = () => ownsWorkspaceCopy(scope) && scope.owner === session.id;
  return isCurrent() ? { data, isCurrent } : undefined;
}

export type ScopedCopyResult = 'copied' | 'failed' | 'stale';
export interface ScopedCopyTransport {
  write: (text: string) => Promise<void>;
  fallback: (text: string, isCurrent: () => boolean) => boolean;
}

// These explicit nonmodal copy controls must not create a fallback behind
// another modal that opens while the direct clipboard write is pending.
function fallbackAvailable() {
  return !Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"]'))
    .some(node => !node.closest('[hidden]') && (!(node instanceof HTMLDialogElement) || node.open));
}
const browserCopy: ScopedCopyTransport = {
  async write(text) {
    const clipboard = navigator.clipboard;
    if (!clipboard?.writeText) throw Error('Clipboard unavailable.');
    await clipboard.writeText(text);
  },
  fallback(text, isCurrent) {
    if (!isCurrent() || !fallbackAvailable()) return false;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.tabIndex = -1;
    document.body.appendChild(textarea);
    try {
      textarea.select();
      return isCurrent() && fallbackAvailable() && document.execCommand('copy');
    } finally { textarea.remove(); }
  },
};

// Only a fresh explicit user click invokes this helper. A direct write that
// has already started cannot be recalled; never make a new fallback request
// or publish success to a different owner if its completion is delayed.
export async function copyScopedText(
  text: string, owns: () => boolean, transport: ScopedCopyTransport = browserCopy,
): Promise<ScopedCopyResult> {
  const isCurrent = () => {
    try { return owns() === true; } catch { return false; }
  };
  if (!isCurrent()) return 'stale';
  try {
    await transport.write(text);
    return isCurrent() ? 'copied' : 'stale';
  } catch {
    if (!isCurrent()) return 'stale';
    let copied = false;
    try { copied = transport.fallback(text, isCurrent); } catch { /* truthful failure */ }
    return !isCurrent() ? 'stale' : copied ? 'copied' : 'failed';
  }
}
