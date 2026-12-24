import type { AgentSession } from '../store/useAgentStore';
import type { TranscriptMessage } from '../store/useTranscriptStore';

export type ExportFormat = 'markdown' | 'html' | 'json' | 'csv' | 'pdf';
export type TranscriptExport = ReturnType<typeof snapshotTranscript>;
export const emptyTranscript = 'No saved user or assistant messages for this session.';

// Do not read credential storage. Mask recognizable credentials if a user pasted
// one into the visible conversation; arbitrary private text still needs review.
function redact(text: string): string {
  return text
    .replace(/\b(?:sk-[\w-]{16,}|AIza[\w-]{35}|gh[pousr]_[\w]{20,}|github_pat_[\w]{20,}|sb_secret_[\w-]{12,})\b/g, '[redacted]')
    .replace(/(\bBearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[redacted]')
    .replace(/(\b(?:[\w-]*api[_ -]?key|access[_ -]?token|refresh[_ -]?token|client[_ -]?secret|password)\b["']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;}]+)/gi, '$1[redacted]');
}

function isoTime(value: number): string | null {
  const date = new Date(value);
  return Number.isFinite(value) && Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

// Provenance is a trusted app-emitted marker for an approved, app-verified
// literal digit lookup, never an inference from an ordinary answer's text.
// Persisted malformed records must not acquire a verification label.
const isVerifiedNoteLookup = (message: TranscriptMessage) =>
  message.role === 'assistant' && message.source === 'verified-note-lookup'
  && message.privateNoteTask === true
  && message.content.length >= 1 && message.content.length <= 32
  && !/[^0-9]/.test(message.content);

// Whitelist fields from this one sidebar session and its own visible transcript.
// Never serialize stores, events/tool payloads, model settings, or attachments.
export function snapshotTranscript(session: AgentSession, messages: readonly TranscriptMessage[]) {
  return {
    format: 'manus-chat-transcript-v1',
    session: { id: redact(session.id), title: redact(session.title), status: session.status, timestamp: isoTime(session.timestamp) },
    messages: messages
      .filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .slice().sort((a, b) => a.timestamp - b.timestamp)
      .map(m => ({ role: m.role, timestamp: isoTime(m.timestamp), content: redact(m.content),
        ...(isVerifiedNoteLookup(m) ? {source: 'verified-note-lookup' as const} : {}) })),
  };
}

const html = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const literalBlock = (value: string) => {
  let length = 3;
  for (const match of value.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1);
  const fence = '`'.repeat(length);
  return fence + 'text\n' + value + '\n' + fence;
};
const csvCell = (value: string) => {
  const literal = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value;
  return '"' + literal.replace(/"/g, '""') + '"';
};
const noteLookupLabel = 'Verified local note lookup (not model-generated)';
const exportedRole = (message: TranscriptExport['messages'][number]) =>
  message.source === 'verified-note-lookup' ? noteLookupLabel : message.role;

export function transcriptText(data: TranscriptExport, format: ExportFormat): string {
  const { session, messages } = data;
  if (format === 'json') return JSON.stringify(data, null, 2);
  if (format === 'csv') {
    // Keep the role machine-readable. The optional source column appears only
    // where a verified note result was recorded; ordinary export schema stays unchanged.
    const hasSource = messages.some(m => m.source === 'verified-note-lookup');
    return [
      ['session_id', 'session_title', 'role', 'timestamp', 'message', ...(hasSource ? ['source'] : [])],
      ...messages.map(m => [session.id, session.title, m.role, m.timestamp ?? '', m.content,
        ...(hasSource ? [m.source === 'verified-note-lookup' ? noteLookupLabel : ''] : [])]),
    ].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }
  if (format === 'html') return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>' + html(session.title) + '</title><style>body{max-width:52rem;margin:3rem auto;padding:0 1rem;font:16px system-ui,sans-serif;color:#25212e}h1,h2{overflow-wrap:anywhere}section{border-top:1px solid #dad7df}p{white-space:pre-wrap;overflow-wrap:anywhere}small{color:#514b5e}</style></head><body><h1>' + html(session.title) + '</h1><small>' + messages.length + ' saved chat messages</small>' + (messages.length ? messages.map(m => '<section><h2>' + html(exportedRole(m)) + '</h2><small>' + html(m.timestamp ?? '') + '</small><p>' + html(m.content) + '</p></section>').join('') : '<p>' + emptyTranscript + '</p>') + '</body></html>';
  if (format === 'markdown') return ['# Session transcript', literalBlock(session.title), ...(
    messages.length ? messages.flatMap(m => ['## ' + exportedRole(m) + (m.timestamp ? ' · ' + m.timestamp : ''), literalBlock(m.content)]) : [emptyTranscript]
  )].join('\n\n') + '\n';
  return [session.title, messages.length + ' saved chat messages', ...(
    messages.length ? messages.flatMap(m => [exportedRole(m) + (m.timestamp ? ' · ' + m.timestamp : ''), m.content]) : [emptyTranscript]
  )].join('\n\n');
}

export function transcriptFilename(title: string, format: ExportFormat) {
  const stem = title.replace(/[<>:"/\\|?*\x00-\x1F\x7F]/g, '_').trim().slice(0, 64).replace(/[ .]+$/, '') || 'session';
  return 'Manus-' + stem + '.' + (format === 'markdown' ? 'md' : format);
}
