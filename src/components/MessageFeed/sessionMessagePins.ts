import type { TranscriptMessage } from '../../store/useTranscriptStore';

export const MAX_SESSION_MESSAGE_PINS = 8;
const MAX_TRANSCRIPT_RECORDS = 200;
const EMPTY_RECORDS: readonly TranscriptMessage[] = Object.freeze([]);
type Presented = { id: string; role: string; content: string; timestamp: number; source?: string };
export interface PinnedMessage {
  readonly record: TranscriptMessage;
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly content: string;
  readonly timestamp: number;
  readonly source: 'composer' | 'agent';
  readonly taskId: string;
}
export interface PinJump {
  readonly owner: string;
  readonly pin: PinnedMessage;
}
export interface PinSnapshot {
  readonly owner?: string;
  readonly pins: readonly PinnedMessage[];
  readonly jump?: PinJump;
  readonly notice: string;
}
export const EMPTY_MESSAGE_PINS: PinSnapshot = Object.freeze({ pins: Object.freeze([]), notice: '' });
export interface LivePinOwner { readonly owner: string; readonly records: readonly TranscriptMessage[] }

// Never give a legacy or presentation-mapped role authority. Accept only own
// plain data properties of the actual recorded user/agent task. Accessors,
// unmarked historical messages, private tasks and exact reports are excluded.
const INVALID = Symbol('non-data property');
function field(record: unknown, key: string): unknown {
  if (!record || typeof record !== 'object') return INVALID;
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  return descriptor ? ('value' in descriptor ? descriptor.value : INVALID) : undefined;
}
function ownArrayLength(value: unknown, max: number): number | undefined {
  if (!Array.isArray(value)) return;
  const length = field(value, 'length');
  return typeof length === 'number' && Number.isSafeInteger(length) && length >= 0 && length <= max ? length : undefined;
}
// Only the actual plain Zustand state can supply ownership; a presentation
// field, prototype, accessor or malformed/ambiguous session cannot.
export function pinOwnerFromState(state: unknown): string | undefined {
  try {
    const owner = field(state, 'currentSessionId');
    if (field(state, 'view') !== 'workspace' || typeof owner !== 'string' || !owner || owner.length > 256) return;
    const sessions = field(state, 'sessions'), length = ownArrayLength(sessions, 2048);
    if (length === undefined) return;
    let matches = 0;
    for (let index = 0; index < length; index++) {
      const id = field(field(sessions, String(index)), 'id');
      if (typeof id !== 'string') return;
      if (id === owner && ++matches > 1) return;
    }
    return matches === 1 ? owner : undefined;
  } catch { return; }
}
export function pinFeatureEnabled(state: unknown): boolean {
  try { return field(field(state, 'flags'), 'enablePinnedMessages') === true; }
  catch { return false; }
}
export function pinRecordsFromState(state: unknown, owner: string): readonly TranscriptMessage[] | undefined {
  try {
    const messages = field(state, 'messagesBySession');
    if (!messages || typeof messages !== 'object' || Array.isArray(messages)) return;
    const records = field(messages, owner);
    if (records === undefined) return EMPTY_RECORDS;
    return ownArrayLength(records, MAX_TRANSCRIPT_RECORDS) === undefined ? undefined : records as TranscriptMessage[];
  } catch { return; }
}
function inspect(record: TranscriptMessage): PinnedMessage | undefined {
  if (!record || typeof record !== 'object') return;
  const proto = Object.getPrototypeOf(record);
  if (proto !== Object.prototype && proto !== null) return;
  const id = field(record, 'id'), role = field(record, 'role'), content = field(record, 'content'),
    timestamp = field(record, 'timestamp'), source = field(record, 'source'), taskId = field(record, 'taskId');
  if (!((role === 'user' && source === 'composer') || (role === 'assistant' && source === 'agent')) ||
      typeof id !== 'string' || !id || id.length > 256 ||
      typeof taskId !== 'string' || !taskId || taskId.length > 256 ||
      typeof content !== 'string' || !content.length || typeof timestamp !== 'number' || !Number.isFinite(timestamp) ||
      ['privateNoteTask', 'privateFileTask', 'htmlVerbatimReport', 'textVerbatimReport'].some(key => field(record, key) !== undefined)) return;
  // Original record + immutable scalar identities, not a new saved message.
  return Object.freeze({ record, id, role, content, timestamp, source, taskId });
}
export function samePinnedMessage(a: PinnedMessage, b: PinnedMessage): boolean {
  return a.record === b.record && a.id === b.id && a.role === b.role && a.content === b.content &&
    a.timestamp === b.timestamp && a.source === b.source && a.taskId === b.taskId;
}
export function matchesPinnedPresentation(pin: PinnedMessage, message: Presented): boolean {
  return pin.id === message.id && pin.role === message.role && pin.content === message.content &&
    pin.timestamp === message.timestamp && pin.source === message.source;
}
function exactRecord(records: readonly TranscriptMessage[], id: string): PinnedMessage | undefined {
  const length = ownArrayLength(records, MAX_TRANSCRIPT_RECORDS);
  if (length === undefined) return;
  let match: TranscriptMessage | undefined;
  for (let index = 0; index < length; index++) {
    const record = field(records, String(index));
    if (!record || typeof record !== 'object') return;
    const rawId = field(record, 'id');
    if (typeof rawId !== 'string') return;
    if (rawId !== id) continue;
    if (match) return;
    match = record as TranscriptMessage;
  }
  return match ? inspect(match) : undefined;
}
export function exactMessageToPin(records: readonly TranscriptMessage[], message: Presented): PinnedMessage | undefined {
  try {
    const pin = exactRecord(records, message.id);
    return pin && matchesPinnedPresentation(pin, message) ? pin : undefined;
  } catch { return; }
}
function retained(records: readonly TranscriptMessage[], pin: PinnedMessage): boolean {
  const actual = exactRecord(records, pin.id);
  return !!actual && samePinnedMessage(actual, pin);
}
export function pinnedSnippet(pin: PinnedMessage): string {
  // Inert, short display only; never copy this abbreviation into the chat
  // record or provider context. Remove misleading invisible formatting.
  const sample = pin.content.slice(0, 280).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  const points = Array.from(sample);
  return points.slice(0, 140).join('') + (pin.content.length > 280 || points.length > 140 ? '…' : '');
}

export class SessionMessagePins {
  private state: PinSnapshot = EMPTY_MESSAGE_PINS;
  private listeners = new Set<() => void>();
  constructor(private liveOwner: () => LivePinOwner | undefined) {}
  snapshot = (): PinSnapshot => this.state;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private publish(next: PinSnapshot): void {
    this.state = Object.freeze(next);
    for (const listener of this.listeners) listener();
  }
  private read(): LivePinOwner | undefined {
    try {
      const live = this.liveOwner(), owner = field(live, 'owner'), records = field(live, 'records');
      return typeof owner === 'string' && owner && owner.length <= 256 &&
        ownArrayLength(records, MAX_TRANSCRIPT_RECORDS) !== undefined ? { owner, records: records as TranscriptMessage[] } : undefined;
    } catch { return; }
  }
  // New snapshot identity irrevocably invalidates old row and jump receipts,
  // even when the owner returns to the same string before React can render.
  retire = (): void => { this.publish({ pins: Object.freeze([]), notice: '' }); };
  refresh = (): void => {
    const before = this.state, live = this.read();
    if (this.state !== before) return;
    if (!live || live.owner !== before.owner) {
      if (live || before.owner || before.pins.length || before.jump || before.notice)
        this.publish({ owner: live?.owner, pins: Object.freeze([]), notice: '' });
      return;
    }
    this.observeRecords(live.owner, live.records);
  };
  // The delivered store transition is relevant even if a prior subscriber
  // already restored the old raw list before our callback sees getState().
  observeRecords = (owner: string, records: readonly TranscriptMessage[], invalidateRenderedReceipt = false): void => {
    const before = this.state;
    if (owner !== before.owner) return;
    let pins: readonly PinnedMessage[];
    try { pins = before.pins.filter(pin => retained(records, pin)); }
    catch { pins = []; }
    if (this.state !== before || (pins.length === before.pins.length && !invalidateRenderedReceipt)) return;
    const jump = before.jump && pins.includes(before.jump.pin) ? before.jump : undefined;
    this.publish({ owner, pins: Object.freeze(pins), jump,
      notice: jump || pins.length === before.pins.length ? before.notice : '' });
  };
  private allCurrent(before: PinSnapshot, owner: string, pin: PinnedMessage): boolean {
    if (this.state !== before || before.owner !== owner) return false;
    const live = this.read();
    try {
      return !!live && live.owner === owner && retained(live.records, pin) && this.state === before;
    } catch { return false; }
  }
  toggle(before: PinSnapshot, owner: string, pin: PinnedMessage): boolean {
    if (!this.allCurrent(before, owner, pin)) return false;
    const existing = before.pins.find(entry => samePinnedMessage(entry, pin));
    if (existing) return this.unpin(before, existing);
    if (before.pins.length >= MAX_SESSION_MESSAGE_PINS) return false;
    this.publish({ owner, pins: Object.freeze([...before.pins, pin]), notice: '' });
    return true;
  }
  unpin(before: PinSnapshot, pin: PinnedMessage): boolean {
    if (!before.owner || !before.pins.includes(pin) || !this.allCurrent(before, before.owner, pin)) return false;
    this.publish({ owner: before.owner, pins: Object.freeze(before.pins.filter(entry => entry !== pin)), notice: '' });
    return true;
  }
  requestJump(before: PinSnapshot, pin: PinnedMessage): boolean {
    if (!before.owner || !before.pins.includes(pin) || !this.allCurrent(before, before.owner, pin)) return false;
    this.publish({ owner: before.owner, pins: before.pins,
      jump: Object.freeze({ owner: before.owner, pin }), notice: 'Finding the pinned message…' });
    return true;
  }
  currentJump(jump: PinJump): boolean {
    const before = this.state;
    return before.jump === jump && before.pins.includes(jump.pin) &&
      this.allCurrent(before, jump.owner, jump.pin);
  }
  // This acknowledgement is used only after the feed verifies its exact
  // mounted visible row and focus. No success comes from the estimate alone.
  finishJump(jump: PinJump, found: boolean): boolean {
    if (!this.currentJump(jump)) return false;
    const before = this.state;
    this.publish({ owner: before.owner, pins: before.pins, notice: found
      ? 'Focused the pinned message.' : 'Could not focus the pinned message. Try Jump again.' });
    return true;
  }
  interruptJump = (jump?: PinJump): void => {
    const before = this.state;
    if (before.jump && (!jump || before.jump === jump)) this.publish({ owner: before.owner, pins: before.pins, notice: '' });
  };
}
