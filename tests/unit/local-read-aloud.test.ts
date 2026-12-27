import { describe, expect, it } from 'vitest';
import { LocalReadAloud, type ReadAloudBackend, readAloudTextProblem,
  MAX_READ_ALOUD_UNITS, READ_ALOUD_START_MS, READ_ALOUD_TOTAL_MS } from '../../src/components/MessageFeed/localReadAloud';
import { exactReadAloudAnswer, ordinaryReadAloudAnswer } from '../../src/components/MessageFeed/readAloudOwner';
import type { TranscriptMessage } from '../../src/store/useTranscriptStore';

const local = (uri = 'local:one', name = 'Local one', localService: unknown = true): SpeechSynthesisVoice =>
  ({ voiceURI: uri, name, lang: 'en-US', localService, default: false }) as SpeechSynthesisVoice;
function fixture(voices = [local()]) {
  let now = 0, timerNumber = 0, current = true, failCancel = false, failSpeak = false;
  const timers = new Map<number, { callback: () => void; at: number }>();
  const created: SpeechSynthesisUtterance[] = [], spoken: SpeechSynthesisUtterance[] = [];
  const callbacks: Array<{ start: () => void; end: () => void; error: () => void }> = [];
  let cancels = 0, discoveries = 0;
  class Engine extends EventTarget {
    voices = voices;
    speaking = false;
    pending = false;
    paused = false;
    getVoices() { discoveries++; return this.voices; }
    speak(utterance: SpeechSynthesisUtterance) {
      spoken.push(utterance);
      this.pending = true;
      const capture = (handler: ((this: SpeechSynthesisUtterance, ev: never) => unknown) | null) =>
        () => handler?.call(utterance, {} as never);
      callbacks.push({ start: capture(utterance.onstart), end: capture(utterance.onend), error: capture(utterance.onerror) });
      if (failSpeak) throw Error('synthetic failure');
    }
    cancel() {
      cancels++;
      if (failCancel) throw Error('synthetic cancellation failure');
      this.speaking = false; this.pending = false; this.paused = false;
    }
    changed() { this.dispatchEvent(new Event('voiceschanged')); }
  }
  const engine = new Engine();
  const backend: ReadAloudBackend = {
    engine: () => engine as unknown as NonNullable<ReturnType<ReadAloudBackend['engine']>>,
    utterance: text => {
      const utterance = { text, voice: null, lang: '', onstart: null, onend: null,
        onerror: null, onpause: null, onresume: null } as unknown as SpeechSynthesisUtterance;
      created.push(utterance);
      return utterance;
    },
    now: () => now,
    schedule: (callback, delay) => {
      const id = ++timerNumber;
      timers.set(id, { callback, at: now + delay });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    unschedule: id => { timers.delete(id as unknown as number); },
  };
  const controller = new LocalReadAloud(backend), owner = Symbol('answer');
  const open = (text = '  **Exact** answer\n  ', key = owner) => controller.open(key, text, () => current);
  const receipt = () => controller.snapshot().receipt!;
  const select = (key = owner, uri = 'local:one') => controller.select(key, receipt(), uri);
  const play = (key = owner) => controller.play(key, receipt());
  const stop = (key = owner) => controller.stop(key, receipt());
  const start = (index: number) => { engine.pending = false; engine.speaking = true; callbacks[index].start(); };
  const end = (index: number) => { engine.pending = false; engine.speaking = false; callbacks[index].end(); };
  const advance = (value: number, fire = true) => {
    now = value;
    if (fire) for (const [id, timer] of [...timers]) if (timer.at <= now && timers.delete(id)) timer.callback();
  };
  return { controller, owner, backend, engine, created, spoken, callbacks, open, select, play, start, end, advance,
    timers, receipt, stop, cancels: () => cancels, discoveries: () => discoveries, setCurrent: (value: boolean) => { current = value; },
    failCancel: () => { failCancel = true; }, failSpeak: () => { failSpeak = true; } };
}

describe('bounded local read aloud contract', () => {
  it('accepts exact bounded visible text and only one ordinary raw recorded agent answer', () => {
    const text = '  **Exact**\r\n 🐉 \ttext  ';
    expect(readAloudTextProblem(text)).toBeUndefined();
    expect(readAloudTextProblem('x'.repeat(MAX_READ_ALOUD_UNITS))).toBeUndefined();
    for (const value of ['<speak><audio src="https://fixture.invalid/never-speech"/></speak>',
      '&lt;speak&gt;content', '＜speak＞content', 'plain & literal', 'plain > literal']) {
      expect(readAloudTextProblem(value)).toContain('markup or entity delimiters');
      const f = fixture();
      expect(f.open(value)).toBe(false);
      expect(f.discoveries()).toBe(0); expect(f.created).toHaveLength(0); expect(f.spoken).toHaveLength(0);
    }
    for (const value of [undefined, '', ' \n\t ', 'x'.repeat(MAX_READ_ALOUD_UNITS + 1), '\u202eA', 'A\u0000', '\ud800'])
      expect(readAloudTextProblem(value)).toBeTruthy();
    const record: TranscriptMessage = { id: 'actual', taskId: 'queue-task', role: 'assistant', source: 'agent',
      content: text, timestamp: 3 };
    expect(ordinaryReadAloudAnswer(record)).toBe(true);
    expect(exactReadAloudAnswer([record], 'actual', text, 3)).toBe(record);
    expect(exactReadAloudAnswer([record, { ...record }], 'actual', text, 3)).toBeUndefined();
    expect(exactReadAloudAnswer([record], 'actual', text.trim(), 3)).toBeUndefined();
    expect(exactReadAloudAnswer([record], 'actual', text, 4)).toBeUndefined();
    for (const other of [
      { ...record, role: 'system' }, { ...record, role: 'user' }, { ...record, source: 'diagnostic' },
      { ...record, source: 'verified-note-lookup' }, { ...record, source: undefined }, { ...record, taskId: undefined },
      { ...record, privateNoteTask: true }, { ...record, privateFileTask: true },
      { ...record, htmlVerbatimReport: true }, { ...record, textVerbatimReport: true },
    ] as TranscriptMessage[]) {
      expect(ordinaryReadAloudAnswer(other)).toBe(false);
      expect(exactReadAloudAnswer([other], 'actual', text, 3)).toBeUndefined();
    }
  });

  it('lists only unambiguous browser-reported local voices, never auto speaks, and uses the fresh exact selected object', () => {
    const voice = local(), f = fixture([voice, local('remote:one', 'Remote voice', false),
      local('dup', 'Duplicate local'), local('dup', 'Duplicate remote', false), local('invalid', 'Not boolean', 'true'),
      local('label-a', 'Same label'), local('label-b', 'Same label')]);
    expect(f.discoveries()).toBe(0);
    const text = '  **Exact** answer\n  ';
    expect(f.open(text)).toBe(true);
    expect(f.controller.snapshot().choices).toEqual([{ uri: 'local:one', name: 'Local one', lang: 'en-US' }]);
    expect(f.controller.snapshot().selected).toBe('');
    expect(f.play()).toBe(false);
    f.select(f.owner, 'remote:one');
    expect(f.play()).toBe(false);
    f.select();
    expect(f.created).toHaveLength(0); expect(f.spoken).toHaveLength(0);
    const fresh = local();
    f.engine.voices = [fresh];
    expect(f.play()).toBe(true);
    expect(f.discoveries()).toBe(2);
    expect(f.spoken).toHaveLength(1);
    expect(f.spoken[0].text).toBe(text);
    expect(f.spoken[0].voice).toBe(fresh);
    expect(f.spoken[0].lang).toBe('en-US');
    expect(f.controller.snapshot().status).toBe('starting');
    expect(f.play()).toBe(false);
    f.start(0); expect(f.controller.snapshot().status).toBe('speaking');
    f.end(0); expect(f.controller.snapshot().status).toBe('finished');
    expect(f.cancels()).toBe(0); expect(f.timers.size).toBe(0);
  });

  it('refuses stale voice selection, empty voices, remote fallback and foreign busy queues without cancellation', () => {
    const f = fixture();
    f.open(); f.select();
    f.engine.voices = [local('local:one', 'Local one', false)];
    expect(f.play()).toBe(false);
    expect(f.controller.snapshot().selected).toBe('');
    expect(f.controller.snapshot().choices).toEqual([]);
    expect(f.spoken).toHaveLength(0); expect(f.created).toHaveLength(0); expect(f.cancels()).toBe(0);
    f.engine.voices = [local()]; f.engine.changed();
    expect(f.controller.snapshot().selected).toBe('');
    expect(f.play()).toBe(false);
    f.select();
    for (const key of ['pending', 'speaking', 'paused'] as const) {
      f.engine[key] = true;
      expect(f.play()).toBe(false);
      expect(f.controller.snapshot().notice).toContain('busy');
      f.engine[key] = false;
    }
    expect(f.cancels()).toBe(0); expect(f.created).toHaveLength(0);
    f.controller.close();
    expect(f.cancels()).toBe(0);
    const absent = new LocalReadAloud({ ...f.backend, engine: () => undefined });
    expect(absent.open(f.owner, 'answer', () => true)).toBe(true);
    expect(absent.snapshot().notice).toContain('unavailable');
    expect(absent.play(f.owner, absent.snapshot().receipt!)).toBe(false);
  });

  it('retires current owner ABA and stale callbacks without stopping a replacement', () => {
    const f = fixture(), newer = Symbol('new');
    f.open(); f.select(); f.play(); f.start(0);
    f.setCurrent(false); f.controller.checkOwner(); f.setCurrent(true);
    expect(f.controller.snapshot().status).toBe('closed');
    expect(f.cancels()).toBe(1); expect(f.timers.size).toBe(0);
    expect(f.open('new exact answer', newer)).toBe(true); f.select(newer); f.play(newer);
    f.callbacks[0].start(); f.callbacks[0].end(); f.callbacks[0].error(); f.controller.close(f.owner);
    expect(f.controller.snapshot().owner).toBe(newer);
    expect(f.controller.snapshot().status).toBe('starting');
    expect(f.cancels()).toBe(1);
    f.start(1);
    f.stop(newer);
    expect(f.cancels()).toBe(2);
    f.callbacks[1].end();
    expect(f.controller.snapshot().status).toBe('review');
    expect(f.spoken).toHaveLength(2);
  });

  it('stops an active voice change and clears the selected voice; never resumes automatically', () => {
    const f = fixture();
    f.open(); f.select(); f.play(); f.start(0);
    f.engine.voices = [local('local:two', 'Local two')];
    f.engine.changed();
    expect(f.cancels()).toBe(1);
    expect(f.controller.snapshot()).toMatchObject({ status: 'review', selected: '',
      choices: [{ uri: 'local:two', name: 'Local two', lang: 'en-US' }] });
    f.callbacks[0].end();
    expect(f.controller.snapshot().status).toBe('review');
    expect(f.play()).toBe(false);
    expect(f.spoken).toHaveLength(1);
  });

  it('does not enqueue if owner retires during browser voice discovery or utterance construction', () => {
    for (const stage of ['enumeration', 'utterance'] as const) {
      const f = fixture();
      f.open(); f.select();
      if (stage === 'enumeration') {
        const get = f.engine.getVoices.bind(f.engine);
        f.engine.getVoices = () => { f.setCurrent(false); f.controller.checkOwner(); return get(); };
      } else {
        const create = f.backend.utterance;
        f.backend.utterance = text => { f.setCurrent(false); f.controller.checkOwner(); return create(text); };
      }
      expect(f.play()).toBe(false);
      expect(f.spoken).toHaveLength(0); expect(f.cancels()).toBe(0);
      expect(f.controller.snapshot().status).toBe('closed');
    }
  });

  it('refuses a browser that does not retain the exact assigned voice, and blocks another Play after an unconfirmed Stop', () => {
    const bad = fixture();
    bad.open(); bad.select();
    const make = bad.backend.utterance;
    bad.backend.utterance = text => {
      const utterance = make(text);
      Object.defineProperty(utterance, 'voice', { get: () => null, set: () => {} });
      return utterance;
    };
    expect(bad.play()).toBe(false); expect(bad.spoken).toHaveLength(0); expect(bad.cancels()).toBe(0);
    const f = fixture();
    f.open(); f.select(); f.play(); f.start(0);
    f.failCancel(); f.stop();
    expect(f.controller.snapshot().blocked).toBe(true);
    expect(f.controller.snapshot().notice).toContain('Reopen the app');
    f.controller.close();
    f.open('another answer', Symbol('new'));
    expect(f.controller.snapshot().blocked).toBe(true);
    expect(f.spoken).toHaveLength(1);
  });

  it('cannot use a retained same-row review receipt or a reentrant owner callback to play a replacement', () => {
    const f = fixture();
    f.open(); f.select();
    const prior = f.receipt();
    f.controller.close(f.owner, prior);
    f.open('new exact answer'); f.select();
    expect(f.receipt()).not.toBe(prior);
    expect(f.controller.play(f.owner, prior)).toBe(false);
    f.controller.close(f.owner, prior);
    expect(f.play()).toBe(true);
    f.controller.stop(f.owner, prior);
    expect(f.cancels()).toBe(0);
    f.stop();
    expect(f.cancels()).toBe(1);

    const late = fixture();
    let retire = false;
    late.controller.open(late.owner, 'ordinary answer', () => {
      if (retire) { retire = false; late.controller.close(late.owner); }
      return true; // The callback's return is stale after synchronous retirement.
    });
    late.select();
    retire = true;
    expect(late.play()).toBe(false);
    expect(late.controller.snapshot().status).toBe('closed');
    expect(late.spoken).toHaveLength(0);
  });

  it('does not open or Play reentrantly while cancelling the previously owned document queue', () => {
    const f = fixture(), replacement = Symbol('replacement');
    f.open(); f.select(); f.play(); f.start(0);
    const oldReceipt = f.receipt(), nativeCancel = f.engine.cancel.bind(f.engine);
    let reentry: boolean | undefined, replay: boolean | undefined;
    f.engine.cancel = () => {
      reentry = f.controller.open(replacement, 'new', () => true);
      replay = f.controller.play(f.owner, oldReceipt);
      f.controller.close(f.owner, oldReceipt);
      nativeCancel();
    };
    f.stop();
    expect(reentry).toBe(false); expect(replay).toBe(false);
    expect(f.controller.snapshot().status).toBe('closed');
    expect(f.spoken).toHaveLength(1); expect(f.cancels()).toBe(1);
    expect(f.open('new exact answer', replacement)).toBe(true);
    f.select(replacement); expect(f.play(replacement)).toBe(true);
    f.callbacks[0].end();
    expect(f.controller.snapshot().owner).toBe(replacement);
    expect(f.controller.snapshot().status).toBe('starting');
  });

  it('checks the exact utterance text, language and local voice again before browser dispatch', () => {
    for (const key of ['text', 'lang', 'voice'] as const) {
      const f = fixture();
      f.open(); f.select();
      const schedule = f.backend.schedule;
      f.backend.schedule = (callback, delay) => {
        const utterance = f.created[0];
        if (key === 'text') utterance.text = '<speak>changed</speak>';
        else if (key === 'lang') utterance.lang = 'fr';
        else utterance.voice = local('remote', 'Remote', false);
        return schedule(callback, delay);
      };
      expect(f.play()).toBe(false);
      expect(f.spoken).toHaveLength(0); expect(f.cancels()).toBe(0);
      expect(f.controller.snapshot().status).toBe('failed');
    }
  });

  it('does not restore stale voice choices after a reentrant voiceschanged enumeration', () => {
    const f = fixture();
    const get = f.engine.getVoices.bind(f.engine);
    let change = true;
    f.engine.getVoices = () => {
      if (change) { change = false; f.engine.changed(); }
      return get();
    };
    f.open();
    expect(f.controller.snapshot().choices).toEqual([]);
    expect(f.controller.snapshot().selected).toBe('');
    expect(f.play()).toBe(false);
    f.controller.refresh(f.owner, f.receipt());
    expect(f.controller.snapshot().choices).toHaveLength(1);
    expect(f.spoken).toHaveLength(0);
  });

  it('cannot recursively Play or reopen during a browser voice enumeration', () => {
    const f = fixture(), other = Symbol('another');
    f.open(); f.select();
    const get = f.engine.getVoices.bind(f.engine);
    let replay: boolean | undefined, reopen: boolean | undefined;
    f.engine.getVoices = () => {
      replay = f.controller.play(f.owner, f.receipt());
      reopen = f.controller.open(other, 'another answer', () => true);
      return get();
    };
    expect(f.play()).toBe(true);
    expect(replay).toBe(false); expect(reopen).toBe(false);
    expect(f.spoken).toHaveLength(1);
  });

  it('uses absolute bounded start and total leases even if the renderer timer is delayed', () => {
    const startLate = fixture();
    startLate.open(); startLate.select(); startLate.play();
    startLate.advance(READ_ALOUD_START_MS, false);
    startLate.start(0);
    expect(startLate.controller.snapshot().status).toBe('failed');
    expect(startLate.cancels()).toBe(1);
    expect(startLate.controller.snapshot().notice).toContain('timed out');
    const delayed = fixture();
    delayed.open(); delayed.select(); delayed.play();
    delayed.advance(READ_ALOUD_START_MS - 1_000, false);
    delayed.start(0);
    expect([...delayed.timers.values()].map(timer => timer.at)).toEqual([READ_ALOUD_TOTAL_MS]);
    delayed.advance(READ_ALOUD_TOTAL_MS - 1);
    expect(delayed.controller.snapshot().status).toBe('speaking');
    delayed.advance(READ_ALOUD_TOTAL_MS);
    expect(delayed.controller.snapshot().status).toBe('failed');
    expect(delayed.cancels()).toBe(1);
    const timeout = fixture();
    timeout.open(); timeout.select(); timeout.play(); timeout.start(0);
    timeout.advance(READ_ALOUD_TOTAL_MS);
    expect(timeout.controller.snapshot().status).toBe('failed');
    expect(timeout.cancels()).toBe(1); expect(timeout.timers.size).toBe(0);
    timeout.callbacks[0].end();
    expect(timeout.controller.snapshot().status).toBe('failed');
    const thrown = fixture();
    thrown.open(); thrown.select(); thrown.failSpeak();
    expect(thrown.play()).toBe(false); expect(thrown.cancels()).toBe(1);
  });
});
