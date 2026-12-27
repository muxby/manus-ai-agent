import type { TranscriptEvent } from '../../store/useTranscriptStore';

// Presentation-only allowlist, pinned to the existing default utility set.
// A future/legacy tool or an ambiguous recorded label is not expandable.
export const RECORDED_UTILITY_RESULT_LABELS = Object.freeze([
  'Result: Utility.wordCount','Result: Utility.slugify','Result: Utility.prettyJson',
  'Result: Utility.validateJson','Result: Utility.jsonSchemaValidate','Result: Utility.base64Encode',
  'Result: Utility.base64Decode','Result: Utility.textHash','Result: Utility.textDiff',
  'Result: Utility.textTruncate','Result: Utility.htmlToText','Result: Utility.numberBaseConvert',
  'Result: Utility.colorConvert','Result: Utility.urlParse','Result: Utility.generateRandomInt',
  'Result: Utility.generateRandomFloat',
] as const);
const labels: ReadonlySet<string> = new Set(RECORDED_UTILITY_RESULT_LABELS);
const withheld: ReadonlySet<string> = new Set([
  'Selected-file task result withheld from activity log.',
  'A tool did not complete in this selected-file task.',
  'Private note-task result withheld from activity log.',
  'A tool did not complete in this note task.',
]);

export type RecordedResultPlacement = 'live' | 'replay';
type EligibleRecord = TranscriptEvent & { success: boolean };
export interface RecordedResultDisclosure {
  readonly owner: string;
  readonly placement: RecordedResultPlacement;
  readonly record: EligibleRecord;
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly success: boolean;
}

export function isRecordedUtilityResult(
  owner: string | null, events: readonly TranscriptEvent[], record: TranscriptEvent | undefined,
): record is EligibleRecord {
  if (!owner || !record || record.sessionId !== owner || record.type !== 'tool_result'
      || typeof record.id !== 'string' || !record.id || !labels.has(record.label)
      || typeof record.detail !== 'string' || typeof record.success !== 'boolean'
      || record.privateFileTask || record.privateNoteTask || withheld.has(record.detail)) return false;
  const first = events.findIndex(event => event?.id === record.id);
  return first >= 0 && events[first] === record && events.findLastIndex(event => event?.id === record.id) === first;
}

export function captureRecordedResult(
  owner: string | null, events: readonly TranscriptEvent[], record: TranscriptEvent, placement: RecordedResultPlacement,
): RecordedResultDisclosure | undefined {
  if (!owner || !isRecordedUtilityResult(owner,events,record)) return;
  // Only a transient presentation reference to an already retained exact
  // record; no new copy, history, persistence or provider message. Pin the
  // immutable field values too, in case an old object is edited in place.
  return Object.freeze({owner,placement,record,id:record.id,label:record.label,detail:record.detail,success:record.success});
}

export function ownsRecordedResult(
  selection: RecordedResultDisclosure, owner: string | null, events: readonly TranscriptEvent[],
): boolean {
  const record=selection.record;
  return selection.owner===owner && record.id===selection.id && record.label===selection.label
    && record.detail===selection.detail && record.success===selection.success
    && isRecordedUtilityResult(owner,events,record);
}

export function visibleRecordedResult(
  selection: RecordedResultDisclosure | undefined, owner: string | null, events: readonly TranscriptEvent[],
  placement: RecordedResultPlacement, visible: readonly TranscriptEvent[],
): RecordedResultDisclosure | undefined {
  return selection && selection.placement===placement && visible.includes(selection.record)
    && ownsRecordedResult(selection,owner,events) ? selection : undefined;
}
