import type { TranscriptEvent } from '../../store/useTranscriptStore';
import { RECORDED_UTILITY_RESULT_LABELS } from '../agent/recordedUtilityResult';

// Presentation only. Do not read a record's detail, model-authored diagram,
// prompt, output or reason. Accepted event IDs distinguish real recorded runs
// from older unscoped records; this is not an authentication of local storage.
const MAX_RECORDS = 300; // the existing transcript retention limit
export const MAX_EXECUTION_ROWS = 60;
const MAX_SESSIONS = 10000;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const knownTools = new Set<string>([
  ...RECORDED_UTILITY_RESULT_LABELS.map(label => label.slice('Result: '.length)),
  'Workspace.listFiles', 'Workspace.readText', 'Workspace.readLines',
  'Workspace.createText', 'Attachments.readText', 'Memory.readNote','Workflow.runTextPreset','MCP.callSelectedLocal','Browser.readSelectedDocument','Plugin.runSelectedRecipe',
]);
const knownStates = new Set(['idle', 'thinking', 'acting', 'waiting', 'failed', 'completed']);
const EMPTY_RECORDS: readonly unknown[] = Object.freeze([]);
const inaccessible = Symbol('unavailable recorded execution');

function field(object: unknown, key: PropertyKey): unknown {
  if (!object || typeof object !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value
    : descriptor ? inaccessible : undefined;
}

function boundedLength(value: unknown, limit: number): number | undefined {
  if (!Array.isArray(value)) return;
  const length = field(value, 'length');
  if (typeof length === 'number' && Number.isSafeInteger(length) && length >= 0 && length <= limit) return length;
}

export function currentExecutionOwner(state: unknown): string | null {
  try {
    const id = field(state, 'currentSessionId');
    if (field(state, 'view') !== 'workspace' || typeof id !== 'string' || !id || id.length > 160 ||
        /[\p{Cc}\p{Cf}\u2028\u2029\uD800-\uDFFF]/u.test(id)) return null;
    const sessions = field(state, 'sessions'), length = boundedLength(sessions, MAX_SESSIONS);
    if (length === undefined) return null;
    let found = 0;
    for (let index = 0; index < length; index++) {
      const session = field(sessions, String(index));
      const sessionId = field(session, 'id');
      if (typeof sessionId !== 'string') return null; // ambiguous owner list
      if (sessionId === id && ++found > 1) return null;
    }
    return found === 1 ? id : null;
  } catch { return null; }
}

// Read exactly one own session entry. No fallback to another session, global
// stream, or unknown persisted data. Return a stable empty array for absent data.
export function executionRecordsFor(state: unknown, owner: string | null): unknown {
  if (!owner) return EMPTY_RECORDS;
  try {
    const sessions = field(state, 'eventsBySession');
    if (!sessions || typeof sessions !== 'object' || Array.isArray(sessions)) return inaccessible;
    const entry = field(sessions, owner);
    return entry === undefined ? EMPTY_RECORDS : entry;
  } catch { return inaccessible; }
}

type Kind = Exclude<TranscriptEvent['type'], 'stream_text' | 'token_usage'>;
type Tone = 'neutral' | 'success' | 'failure';
interface AcceptedId { id: string; runId: string; ordinal: number; }
export interface ExecutionRow extends AcceptedId {
  readonly type: Kind;
  readonly title: string;
  readonly status: string;
  readonly tone: Tone;
  readonly startsSegment: boolean;
}
interface Presentation { type: Kind; title: string; status: string; tone: Tone; }
export interface ExecutionProjection {
  readonly available: boolean;
  readonly rows: readonly ExecutionRow[];
  readonly omitted: number;
}

const unavailable: ExecutionProjection = Object.freeze({ available: false, rows: Object.freeze([]), omitted: 0 });

function acceptedId(value: unknown): AcceptedId | undefined {
  if (typeof value !== 'string' || value.length > 100 || !value.startsWith('run_event:')) return;
  try {
    const parts: unknown = JSON.parse(value.slice('run_event:'.length));
    if (!Array.isArray(parts) || parts.length !== 2 || typeof parts[0] !== 'string' || !UUID.test(parts[0]) ||
        typeof parts[1] !== 'number' || !Number.isSafeInteger(parts[1]) || parts[1] < 0 ||
        value !== 'run_event:' + JSON.stringify(parts)) return;
    return { id: value, runId: parts[0], ordinal: parts[1] };
  } catch { return; }
}

function toolTitle(record: unknown, type: 'tool_call' | 'tool_result'): string {
  const label = field(record, 'label');
  const prefix = type === 'tool_call' ? 'Tool: ' : 'Result: ';
  // Only fixed known tool names, never arbitrary model text/paths.
  return typeof label === 'string' && label.startsWith(prefix) &&
    knownTools.has(label.slice(prefix.length)) ? label : type === 'tool_call' ? 'Tool request' : 'Tool result';
}

function presentation(record: unknown): Presentation | undefined {
  const type = field(record, 'type');
  switch (type) {
    case 'status_change': {
      const status = field(record, 'status');
      return {type, title: 'Status', status: typeof status === 'string' && knownStates.has(status)
        ? 'Recorded state: ' + status : 'State not recorded', tone: 'neutral'};
    }
    case 'thought': return {type, title: 'Thought event', status: 'Recorded', tone: 'neutral'};
    case 'tool_call': return {type, title: toolTitle(record, type), status: 'Request recorded', tone: 'neutral'};
    case 'tool_result': {
      const success = field(record, 'success');
      return {type, title: toolTitle(record, type),
        status: success === true ? 'Succeeded' : success === false ? 'Did not succeed' : 'Outcome not recorded',
        tone: success === true ? 'success' : success === false ? 'failure' : 'neutral'};
    }
    case 'final_answer': return {type, title: 'Final answer event', status: 'Answer recorded', tone: 'neutral'};
    case 'error': return {type, title: 'Error event', status: 'Error recorded', tone: 'failure'};
    case 'breakpoint_hit': return {type, title: 'Approval event', status: 'Approval requested', tone: 'neutral'};
    case 'self_correction': return {type, title: 'Correction event', status: 'Recorded', tone: 'neutral'};
    case 'orchestrator_event': return {type, title: 'Coordination event', status: 'Recorded', tone: 'neutral'};
    case 'task_decomposed': return {type, title: 'Plan event', status: 'Recorded; diagram not rendered', tone: 'neutral'};
    default: return;
  }
}

export function recordedExecution(owner: string | null, records: unknown): ExecutionProjection {
  if (!owner) return unavailable;
  try {
    const length = boundedLength(records, MAX_RECORDS);
    if (length === undefined) return unavailable;
    const snapshots: Array<{ record: unknown; id?: AcceptedId }> = [];
    const counts = new Map<string, number>();
    for (let index = 0; index < length; index++) {
      const record = field(records, String(index));
      const id = acceptedId(field(record, 'id'));
      snapshots.push({ record, id });
      if (id) counts.set(id.id, (counts.get(id.id) ?? 0) + 1);
    }
    const selected: Array<AcceptedId & Presentation> = [];
    for (const {record, id} of snapshots) {
      if (!id || counts.get(id.id) !== 1 || field(record, 'sessionId') !== owner) continue;
      const row = presentation(record);
      if (row) selected.push({...id, ...row});
    }
    const recent = selected.slice(-MAX_EXECUTION_ROWS);
    const rows = recent.map((row, index): ExecutionRow => {
      const previous = recent[index - 1];
      return { ...row, startsSegment: !previous || previous.runId !== row.runId || previous.ordinal >= row.ordinal };
    });
    return { available: true, rows, omitted: length - rows.length };
  } catch { return unavailable; }
}
