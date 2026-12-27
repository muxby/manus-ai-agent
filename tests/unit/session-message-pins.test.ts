import { describe, expect, it } from 'vitest';
import { exactMessageToPin, MAX_SESSION_MESSAGE_PINS, pinnedSnippet, SessionMessagePins,
  pinOwnerFromState, pinFeatureEnabled, pinRecordsFromState, type LivePinOwner } from '../../src/components/MessageFeed/sessionMessagePins';
import type { TranscriptMessage } from '../../src/store/useTranscriptStore';

const record = (id: string, extra: Partial<TranscriptMessage> = {}): TranscriptMessage => ({
  id, role: 'assistant', source: 'agent', taskId: 'task:' + id, content: 'answer:' + id, timestamp: 10, ...extra,
});
const fixture = (records: TranscriptMessage[]) => {
  let live: LivePinOwner | undefined = { owner: 'a', records };
  let beforeRead: (() => void) | undefined;
  const pins = new SessionMessagePins(() => { beforeRead?.(); return live; });
  pins.refresh();
  const pin = (message: TranscriptMessage) => exactMessageToPin(records, message)!;
  return { pins, pin, select: (owner?: LivePinOwner) => { live = owner; pins.retire(); pins.refresh(); },
    replace: (owner?: LivePinOwner) => { live = owner; pins.refresh(); },
    withRead: (fn?: () => void) => { beforeRead = fn; },
    toggle: (message: TranscriptMessage) => pins.toggle(pins.snapshot(), 'a', pin(message)) };
};

describe('temporary session message pins', () => {
  it('requires unique raw ordinary task provenance, not presentation-mapped or private rows', () => {
    const good = record('good'), user = record('user', { role: 'user', source: 'composer' });
    expect(exactMessageToPin([good, user], good)?.record).toBe(good);
    expect(exactMessageToPin([good, user], user)?.record).toBe(user);
    for (const bad of [record('legacy', { source: undefined, taskId: undefined }),
      record('unproven', { taskId: undefined }), record('system', { role: 'system' }),
      record('note', { privateNoteTask: true }), record('file', { privateFileTask: true }),
      record('note-result', { source: 'verified-note-lookup' }),
      record('diagnostic', { source: 'diagnostic' }), record('html', { htmlVerbatimReport: true }),
      record('text', { textVerbatimReport: true }), record('wrong-user', { role: 'user' }),
      record('wrong-assistant', { source: 'composer' })]) {
      expect(exactMessageToPin([bad], { ...bad, role: bad.role === 'system' ? 'assistant' : bad.role })).toBeUndefined();
    }
    expect(exactMessageToPin([good, { ...good }], good)).toBeUndefined();
    expect(exactMessageToPin([good], { ...good, content: 'different visible text' })).toBeUndefined();
    expect(exactMessageToPin([good], { ...good, timestamp: 11 })).toBeUndefined();
    expect(exactMessageToPin([good], { ...good, source: undefined })).toBeUndefined();
    // Malformed/accessor records cannot silently acquire identity or be
    // ignored as possible duplicate identities. No accessor is invoked.
    let getter = 0;
    const accessor = Object.defineProperty(record('other'), 'id', { get: () => { getter++; return good.id; } });
    expect(exactMessageToPin([good, accessor], good)).toBeUndefined();
    expect(getter).toBe(0);
    expect(exactMessageToPin(Array.from({ length: 201 }, (_, i) => i === 0 ? good : record(String(i))), good)).toBeUndefined();
  });

  it('fails closed for owner, feature, transcript-map and raw-array accessors without invoking them', () => {
    const a = record('a'), owner = { currentSessionId: 'a', view: 'workspace', sessions: [{ id: 'a' }] };
    let reads = 0;
    const getter = () => { reads++; return 'a'; };
    expect(pinOwnerFromState(owner)).toBe('a');
    expect(pinOwnerFromState({ ...owner, sessions: [{ id: 'a' }, { id: 'a' }] })).toBeUndefined();
    expect(pinOwnerFromState({ ...owner, view: 'settings' })).toBeUndefined();
    expect(pinOwnerFromState(Object.defineProperty({ ...owner }, 'currentSessionId', { get: getter }))).toBeUndefined();
    expect(pinOwnerFromState({ ...owner, sessions: [Object.defineProperty({}, 'id', { get: getter })] })).toBeUndefined();
    expect(pinFeatureEnabled({ flags: { enablePinnedMessages: true } })).toBe(true);
    expect(pinFeatureEnabled({ flags: Object.defineProperty({}, 'enablePinnedMessages', { get: getter }) })).toBe(false);
    expect(pinRecordsFromState({ messagesBySession: { a: [a] } }, 'a')).toEqual([a]);
    expect(pinRecordsFromState({ messagesBySession: Object.defineProperty({}, 'a', { get: getter }) }, 'a')).toBeUndefined();
    expect(pinRecordsFromState({ messagesBySession: Object.create({ a: [a] }) }, 'a')).toEqual([]);
    const malformed = Object.defineProperty([a], '0', { get: () => { reads++; return a; } });
    expect(exactMessageToPin(malformed, a)).toBeUndefined();
    expect(reads).toBe(0);
    const f = fixture([a]);
    expect(f.toggle(a)).toBe(true);
    f.pins.observeRecords('a', malformed);
    expect(f.pins.snapshot().pins).toEqual([]);
    expect(reads).toBe(0);
  });

  it('keeps eight references in chosen order, refuses a ninth without eviction and unpins only the selected shortcut', () => {
    const records = Array.from({ length: 9 }, (_, index) => record('row:' + index));
    const f = fixture(records);
    for (const item of records.slice(0, 8)) expect(f.toggle(item)).toBe(true);
    const full = f.pins.snapshot();
    expect(full.pins.map(pin => pin.record)).toEqual(records.slice(0, MAX_SESSION_MESSAGE_PINS));
    expect(f.toggle(records[8])).toBe(false);
    expect(f.pins.snapshot()).toBe(full);
    expect(f.pins.unpin(full, full.pins[3])).toBe(true);
    expect(f.pins.unpin(full, full.pins[2])).toBe(false);
    expect(f.toggle(records[8])).toBe(true);
    expect(f.pins.snapshot().pins.map(pin => pin.id)).toEqual(records.filter((_, i) => i !== 3).map(item => item.id));
    expect(records).toHaveLength(9);
    expect(f.toggle(records[8])).toBe(true);
    expect(f.pins.snapshot().pins).toHaveLength(7);
  });

  it('retires exact pending jumps and all pin receipts on owner/view/hidden ABA, with same ids and text', () => {
    const message = record('shared'), other = { ...message };
    const f = fixture([message]);
    expect(f.toggle(message)).toBe(true);
    const first = f.pins.snapshot(), selected = first.pins[0];
    expect(f.pins.requestJump(first, selected)).toBe(true);
    const pending = f.pins.snapshot().jump!;
    expect(f.pins.currentJump(pending)).toBe(true);
    f.select({ owner: 'b', records: [other] });
    expect(f.pins.snapshot().pins).toEqual([]);
    f.select({ owner: 'a', records: [message] });
    expect(f.pins.snapshot().pins).toEqual([]);
    expect(f.pins.finishJump(pending, true)).toBe(false);
    expect(f.pins.toggle(first, 'a', f.pin(message))).toBe(false);
    expect(f.pins.requestJump(first, selected)).toBe(false);
    expect(f.toggle(message)).toBe(true);
    f.select(undefined); f.select({ owner: 'a', records: [message] });
    expect(f.pins.snapshot().pins).toEqual([]);
  });

  it('prunes raw replacements, private changes, duplicate ids and retention loss even after a delivered ABA', () => {
    const a = record('a'), b = record('b'), c = record('c');
    const f = fixture([a, b, c]);
    expect(f.toggle(a) && f.toggle(b) && f.toggle(c)).toBe(true);
    const first = f.pins.snapshot();
    expect(f.pins.requestJump(first, first.pins[1])).toBe(true);
    const jump = f.pins.snapshot().jump!;
    f.replace({ owner: 'a', records: [a, { ...b }, c] });
    expect(f.pins.snapshot().pins.map(pin => pin.record)).toEqual([a, c]);
    expect(f.pins.currentJump(jump)).toBe(false);
    f.replace({ owner: 'a', records: [a, b, c] });
    expect(f.pins.snapshot().pins.map(pin => pin.id)).toEqual(['a', 'c']);
    // Delivered state had lost a even though the current store already
    // restored it; its receipt may not return.
    f.pins.observeRecords('a', [b, c]);
    f.pins.refresh();
    expect(f.pins.snapshot().pins.map(pin => pin.id)).toEqual(['c']);
    f.replace({ owner: 'a', records: [a, b, c, { ...c }] });
    expect(f.pins.snapshot().pins).toEqual([]);
    f.replace({ owner: 'a', records: [a, b, c] });
    expect(f.toggle(a)).toBe(true);
    a.privateFileTask = true;
    f.pins.refresh();
    expect(f.pins.snapshot().pins).toEqual([]);
  });

  it('invalidates unpinned rendered receipts on a delivered raw-array ABA without deleting unrelated valid pins', () => {
    const a = record('a'), b = record('b');
    const f = fixture([a,b]);
    expect(f.toggle(a)).toBe(true);
    const before = f.pins.snapshot(), oldB = f.pin(b);
    f.pins.observeRecords('a', [a], true);
    f.pins.observeRecords('a', [a,b], true);
    expect(f.pins.snapshot().pins.map(pin => pin.record)).toEqual([a]);
    expect(f.pins.toggle(before, 'a', oldB)).toBe(false);
    expect(f.toggle(b)).toBe(true);
  });

  it('does not allow a reentrant owner read to consume an old snapshot even when it returns the original owner', () => {
    const message = record('a');
    const f = fixture([message]);
    const first = f.pins.snapshot(), candidate = f.pin(message);
    f.withRead(() => { f.withRead(); f.select(undefined); f.select({ owner: 'a', records: [message] }); });
    expect(f.pins.toggle(first, 'a', candidate)).toBe(false);
    expect(f.pins.snapshot().pins).toEqual([]);
    expect(f.toggle(message)).toBe(true);
    const selected = f.pins.snapshot();
    expect(f.pins.requestJump(selected, selected.pins[0])).toBe(true);
    const pending = f.pins.snapshot().jump!;
    f.withRead(() => { f.withRead(); f.select(undefined); f.select({ owner: 'a', records: [message] }); });
    expect(f.pins.finishJump(pending, true)).toBe(false);
    expect(f.pins.snapshot().notice).toBe('');
  });

  it('keeps new jump receipts independent; an interrupted old jump cannot report or cancel a later one', () => {
    const message = record('a');
    const f = fixture([message]);
    f.toggle(message);
    const pin = f.pins.snapshot().pins[0];
    expect(f.pins.requestJump(f.pins.snapshot(), pin)).toBe(true);
    const first = f.pins.snapshot().jump!;
    f.pins.interruptJump(first);
    expect(f.pins.requestJump(f.pins.snapshot(), pin)).toBe(true);
    const second = f.pins.snapshot().jump!;
    expect(first).not.toBe(second);
    f.pins.interruptJump(first);
    expect(f.pins.currentJump(second)).toBe(true);
    expect(f.pins.finishJump(first, true)).toBe(false);
    expect(f.pins.finishJump(second, false)).toBe(true);
    expect(f.pins.snapshot().notice).toBe('Could not focus the pinned message. Try Jump again.');
    expect(f.pins.snapshot().jump).toBeUndefined();
    expect(f.pins.requestJump(f.pins.snapshot(), pin)).toBe(true);
    expect(f.pins.finishJump(f.pins.snapshot().jump!, true)).toBe(true);
    expect(f.pins.snapshot().notice).toBe('Focused the pinned message.');
  });

  it('only derives a short inert preview; the exact original remains unchanged', () => {
    const message = record('preview', { content: 'A\u202e\n <b>literal</b> ' + '🙂'.repeat(200) });
    const f = fixture([message]), pin = f.pin(message);
    expect(pinnedSnippet(pin)).toContain('A <b>literal</b>');
    expect(pinnedSnippet(pin)).not.toContain('\u202e');
    expect(Array.from(pinnedSnippet(pin)).length).toBeLessThanOrEqual(141);
    expect(pinnedSnippet(pin)).toMatch(/…$/);
    expect(pin.content).toBe(message.content);
  });
});
