// One explicit assistant-answer read-aloud, using only browser-reported local
// speech voices. No agent tools, provider/network bridge, audio recording or storage.
export const MAX_READ_ALOUD_UNITS = 1_200;
export const MAX_READ_ALOUD_BYTES = 4_096;
export const READ_ALOUD_START_MS = 10_000;
export const READ_ALOUD_TOTAL_MS = 120_000;
const unsafeText = /[\p{Cf}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029\uD800-\uDFFF]/u;
export function readAloudTextProblem(text: unknown): string | undefined {
  if (typeof text !== 'string' || !text.length) return 'Read aloud needs a nonempty answer.';
  if (text.length > MAX_READ_ALOUD_UNITS || new TextEncoder().encode(text).byteLength > MAX_READ_ALOUD_BYTES)
    return 'Read aloud supports short answers only (up to 1,200 characters and 4 KiB of text).';
  if (!text.trim()) return 'Read aloud needs a nonempty answer.';
  // Web Speech can interpret a complete SSML document, potentially with
  // external media, rather than treating the input as literal text. Refuse
  // markup/entity delimiters, including compatibility equivalents. This
  // normalization is a refusal check only; never change the spoken answer.
  if (/[<>&]/u.test(text) || /[<>&]/u.test(text.normalize('NFKC')))
    return 'Read aloud refuses speech markup or entity delimiters (<, >, &). No speech is requested.';
  if (unsafeText.test(text)) return 'Read aloud does not support this answer’s hidden formatting or control characters.';
}

export type LocalReadAloudVoice = Readonly<{ uri: string; name: string; lang: string }>;
export type ReadAloudStatus = 'closed' | 'review' | 'starting' | 'speaking' | 'finished' | 'failed';
type VoiceEntry = { option: LocalReadAloudVoice; voice: SpeechSynthesisVoice };
type SpeechEngine = Pick<SpeechSynthesis, 'getVoices' | 'speaking' | 'pending' | 'paused' | 'speak' | 'cancel' | 'addEventListener' | 'removeEventListener'>;
export interface ReadAloudBackend {
  engine(): SpeechEngine | undefined;
  utterance(text: string): SpeechSynthesisUtterance;
  now(): number;
  schedule(callback: () => void, delay: number): ReturnType<typeof setTimeout>;
  unschedule(timer: ReturnType<typeof setTimeout>): void;
}
const browserBackend: ReadAloudBackend = {
  engine: () => typeof window !== 'undefined' && typeof window.SpeechSynthesisUtterance === 'function'
    ? window.speechSynthesis : undefined,
  utterance: text => new window.SpeechSynthesisUtterance(text),
  now: () => performance.now(),
  schedule: (callback, delay) => setTimeout(callback, delay),
  unschedule: timer => clearTimeout(timer),
};
const unsupported = 'No browser-reported local speech voice is available here. Read aloud is unavailable; no cloud fallback is used.';
const failed = 'The browser could not read this answer with the selected local voice. No fallback was requested.';
const stopUnconfirmed = 'Could not confirm the browser stopped its speech. Reopen the app before another read aloud.';
const queueBusy = 'The browser speech queue is busy. Wait for it to become idle; Manus will not cancel unrelated speech.';
const timedOut = 'Read aloud timed out. Manus requested that its speech stop.';
const voiceChanged = 'The browser’s local voices changed. Select a local voice again before playing.';
const boundedMetadata = (value: unknown, max: number): value is string =>
  typeof value === 'string' && !!value.trim() && value.length <= max && !/[\p{Cc}\p{Cf}\u2028\u2029\uD800-\uDFFF]/u.test(value);
function sameOption(a: LocalReadAloudVoice | undefined, b: LocalReadAloudVoice | undefined) {
  return !!a && !!b && a.uri === b.uri && a.name === b.name && a.lang === b.lang;
}
function optionFor(voice: SpeechSynthesisVoice): LocalReadAloudVoice | undefined {
  const uri = voice.voiceURI, name = voice.name, lang = voice.lang;
  return voice.localService === true && boundedMetadata(uri, 256) && boundedMetadata(name, 128)
    && typeof lang === 'string' && /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/.test(lang) && lang.length <= 48
    ? Object.freeze({ uri, name, lang }) : undefined;
}
// Duplicate URIs (including remote entries) cannot identify an exact voice.
// Duplicate displayed labels are also refused rather than silently choose.
function enumerate(engine: SpeechEngine): VoiceEntry[] | undefined {
  try {
    const voices = engine.getVoices();
    if (!Array.isArray(voices) || voices.length > 256) return;
    const entries = voices.map(voice => ({
      voice, uri: voice.voiceURI, option: optionFor(voice),
    }));
    return entries.flatMap(entry => {
      const option = entry.option;
      if (!option || entry.uri !== option.uri || entries.filter(other => other.uri === option.uri).length !== 1 ||
          entries.filter(other => other.option?.name === option.name && other.option?.lang === option.lang).length !== 1) return [];
      return [{ option, voice: entry.voice }];
    });
  } catch { return undefined; }
}
function safeCurrent(current: () => boolean) { try { return current() === true; } catch { return false; } }
function idle(engine: SpeechEngine): boolean {
  try { return engine.speaking === false && engine.pending === false && engine.paused === false; }
  catch { return false; }
}

export interface ReadAloudSnapshot {
  readonly owner: symbol | null;
  readonly receipt: symbol | null;
  readonly status: ReadAloudStatus;
  readonly choices: readonly LocalReadAloudVoice[];
  readonly selected: string;
  readonly notice: string;
  readonly blocked: boolean;
}
type Review = {
  owner: symbol;
  receipt: symbol;
  text: string;
  current: () => boolean;
  engine?: SpeechEngine;
  listener?: EventListener;
  choices: readonly LocalReadAloudVoice[];
  selected?: LocalReadAloudVoice;
  voiceEpoch: number;
  refreshing: boolean;
};
type Ticket = {
  review: Review;
  engine: SpeechEngine;
  option: LocalReadAloudVoice;
  voice: SpeechSynthesisVoice;
  utterance: SpeechSynthesisUtterance;
  requested: boolean;
  started: boolean;
  startDeadline: number;
  deadline: number;
  lastClock: number;
  timer?: ReturnType<typeof setTimeout>;
};
const noChoices: readonly LocalReadAloudVoice[] = Object.freeze([]);
const closedSnapshot: ReadAloudSnapshot = Object.freeze({
  owner: null, receipt: null, status: 'closed', choices: noChoices, selected: '', notice: '', blocked: false,
});

// The workspace owns one instance across session/feed remounts. It retains
// only one review and one exact utterance, never the transcript or audio.
export class LocalReadAloud {
  private review?: Review;
  private ticket?: Ticket;
  private blocked = false;
  private retiring = 0;
  private opening = false;
  private preparing = false;
  private revision = 0;
  private state = closedSnapshot;
  private readonly listeners = new Set<() => void>();
  constructor(private readonly backend: ReadAloudBackend = browserBackend) {}
  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private publish(state: ReadAloudSnapshot) {
    this.state = Object.freeze(state);
    for (const listener of [...this.listeners]) {
      try { listener(); } catch { /* An unavailable UI is not consent. */ }
    }
  }
  private owns(review: Review): boolean {
    return this.review === review && safeCurrent(review.current) && this.review === review;
  }
  private present(review: Review, status: ReadAloudStatus, notice = '', ticket?: Ticket) {
    if (!this.owns(review) || (ticket ? this.ticket !== ticket : this.ticket?.review === review)) return;
    this.publish({ owner: review.owner, receipt: review.receipt, status, choices: review.choices,
      selected: review.selected?.uri ?? '', notice: this.blocked ? stopUnconfirmed : notice, blocked: this.blocked });
  }
  private stopTicket(ticket: Ticket, cancel: boolean) {
    if (this.ticket !== ticket) return;
    // Retire identity before touching the document's speech queue. cancel()
    // may synchronously emit callbacks; stale callbacks cannot own new speech.
    this.ticket = undefined;
    this.retiring++;
    try {
      if (ticket.timer !== undefined) {
        try { this.backend.unschedule(ticket.timer); } catch { /* callback no longer owns this ticket */ }
        ticket.timer = undefined;
      }
      try {
        ticket.utterance.onstart = null; ticket.utterance.onend = null;
        ticket.utterance.onerror = null; ticket.utterance.onpause = null; ticket.utterance.onresume = null;
      } catch { /* still request cancellation of this speech */ }
      // Never cancel a foreign/busy queue before our own speak was requested.
      if (cancel && ticket.requested) {
        try { ticket.engine.cancel(); } catch { this.blocked = true; }
      }
    } finally { this.retiring--; }
  }
  private finish(ticket: Ticket, status: ReadAloudStatus, notice: string, cancel: boolean) {
    if (this.ticket !== ticket) return;
    const review = ticket.review;
    this.stopTicket(ticket, cancel);
    if (this.owns(review)) this.present(review, status, notice);
    else if (this.review === review) this.close(review.owner, review.receipt);
  }
  close(owner?: symbol, receipt?: symbol) {
    const review = this.review;
    if (!review || (owner !== undefined && review.owner !== owner) ||
        (receipt !== undefined && review.receipt !== receipt)) return;
    this.review = undefined;
    this.revision++;
    this.retiring++;
    try {
      if (review.engine && review.listener) {
        try { review.engine.removeEventListener('voiceschanged', review.listener); } catch { /* stale listener cannot own review */ }
      }
      if (this.ticket?.review === review) this.stopTicket(this.ticket, true);
    } finally { this.retiring--; }
    if (!this.review) this.publish(this.blocked ? { ...closedSnapshot, blocked: true } : closedSnapshot);
  }
  checkOwner = () => {
    const review = this.review;
    if (review && !this.owns(review)) this.close(review.owner, review.receipt);
  };
  private refreshReview(review: Review, notice = '') {
    if (!this.owns(review) || this.retiring) return;
    const epoch = ++review.voiceEpoch;
    review.selected = undefined;
    if (review.refreshing) {
      // A synchronous voiceschanged notification invalidates the outer
      // enumeration instead of recursing or restoring its old selection.
      review.choices = noChoices;
      this.present(review, 'review', voiceChanged);
      return;
    }
    review.refreshing = true;
    let voices: VoiceEntry[] | undefined;
    try { voices = review.engine && !this.blocked ? enumerate(review.engine) : undefined; }
    finally { review.refreshing = false; }
    if (!this.owns(review) || epoch !== review.voiceEpoch) return;
    review.choices = voices?.length ? Object.freeze(voices.map(entry => entry.option)) : noChoices;
    this.present(review, 'review', review.choices.length ? notice : unsupported);
  }
  open(owner: symbol, text: string, current: () => boolean): boolean {
    if (this.retiring || this.opening || this.preparing || readAloudTextProblem(text)) return false;
    this.opening = true;
    try { return this.openReview(owner, text, current); }
    finally { this.opening = false; }
  }
  private openReview(owner: symbol, text: string, current: () => boolean): boolean {
    const revision = this.revision;
    if (!safeCurrent(current) || revision !== this.revision || this.retiring) return false;
    const expected = revision + (this.review ? 1 : 0);
    this.close();
    if (this.review || this.revision !== expected || this.retiring ||
        !safeCurrent(current) || this.review || this.revision !== expected || this.retiring) return false;
    const review: Review = { owner, receipt: Symbol('read-aloud-review'), text, current,
      choices: noChoices, voiceEpoch: 0, refreshing: false };
    this.review = review;
    this.revision++;
    if (!this.blocked) {
      try {
        const engine = this.backend.engine();
        if (engine && this.owns(review)) {
          review.engine = engine;
          const listener: EventListener = () => {
            if (!this.owns(review)) return;
            if (this.retiring) {
              review.voiceEpoch++; review.selected = undefined; review.choices = noChoices;
              return;
            }
            if (this.ticket?.review === review) this.stopTicket(this.ticket, true);
            this.refreshReview(review, voiceChanged);
          };
          review.listener = listener;
          engine.addEventListener('voiceschanged', listener);
        }
      } catch {
        // Do not speak if local-voice lifecycle notifications are unavailable.
        if (review.engine && review.listener) {
          try { review.engine.removeEventListener('voiceschanged', review.listener); } catch { /* owner checked */ }
        }
        review.engine = undefined; review.listener = undefined;
      }
    }
    if (!this.owns(review)) { if (this.review === review) this.close(review.owner, review.receipt); return false; }
    this.refreshReview(review);
    return this.owns(review);
  }
  refresh(owner: symbol, receipt: symbol) {
    const review = this.review;
    if (review?.owner === owner && review.receipt === receipt && this.owns(review) &&
        !this.ticket && !this.retiring && !this.opening && !this.preparing) this.refreshReview(review);
  }
  select(owner: symbol, receipt: symbol, uri: string) {
    const review = this.review;
    if (review?.owner !== owner || review.receipt !== receipt || !this.owns(review) || this.ticket ||
        this.blocked || this.retiring || this.opening || this.preparing || review.refreshing) return;
    review.selected = review.choices.find(option => option.uri === uri);
    this.present(review, 'review');
  }
  stop(owner: symbol, receipt: symbol) {
    const ticket = this.ticket;
    if (ticket?.review.owner !== owner || ticket.review.receipt !== receipt) return;
    this.finish(ticket, 'review', 'Stop requested. Wait for the browser speech queue to become idle before playing again.', true);
  }
  private validTicket(ticket: Ticket, cancelIfInvalid: boolean): boolean {
    if (this.ticket !== ticket) return false;
    if (!this.owns(ticket.review)) {
      this.finish(ticket, 'failed', failed, cancelIfInvalid);
      return false;
    }
    try {
      const now = this.backend.now();
      if (!Number.isFinite(now) || now < ticket.lastClock ||
          now >= (ticket.started ? ticket.deadline : ticket.startDeadline)) {
        this.finish(ticket, 'failed', timedOut, cancelIfInvalid); return false;
      }
      ticket.lastClock = now;
      if (!sameOption(optionFor(ticket.voice), ticket.option) || ticket.utterance.voice !== ticket.voice) {
        this.finish(ticket, 'failed', voiceChanged, cancelIfInvalid); return false;
      }
      if (ticket.utterance.text !== ticket.review.text || ticket.utterance.lang !== ticket.option.lang ||
          readAloudTextProblem(ticket.review.text)) {
        this.finish(ticket, 'failed', failed, cancelIfInvalid); return false;
      }
    } catch {
      this.finish(ticket, 'failed', failed, cancelIfInvalid); return false;
    }
    return this.ticket === ticket && this.owns(ticket.review) && this.ticket === ticket;
  }
  private arm(ticket: Ticket) {
    if (!this.validTicket(ticket, true)) return;
    try {
      if (ticket.timer !== undefined) this.backend.unschedule(ticket.timer);
      if (!this.validTicket(ticket, true)) return;
      const remaining = (ticket.started ? ticket.deadline : ticket.startDeadline) - ticket.lastClock;
      const timer = this.backend.schedule(() => {
        ticket.timer = undefined;
        // A delayed timer cannot extend the absolute lease, and an early
        // timer simply rearms the remaining bounded interval.
        if (this.validTicket(ticket, true)) this.arm(ticket);
      }, Math.max(1, Math.ceil(remaining)));
      if (this.ticket === ticket && this.owns(ticket.review) && this.ticket === ticket) ticket.timer = timer;
      else {
        this.backend.unschedule(timer);
        this.finish(ticket, 'failed', failed, true);
      }
    } catch { this.finish(ticket, 'failed', failed, true); }
  }

  // Called synchronously only by the selected row's trusted Play click.
  // A fresh, unique local-reported voice is assigned explicitly, never the
  // default voice, and a busy speech queue is never interrupted to start.
  play(owner: symbol, receipt: symbol): boolean {
    const review = this.review;
    if (review?.owner !== owner || review.receipt !== receipt || this.ticket || this.blocked || this.retiring ||
        this.opening || this.preparing || review.refreshing || !review.engine || !review.selected ||
        readAloudTextProblem(review.text)) return false;
    this.preparing = true;
    try { return this.owns(review) && this.preparePlay(review); }
    finally { this.preparing = false; }
  }
  private preparePlay(review: Review): boolean {
    const engine = review.engine, selected = review.selected, epoch = review.voiceEpoch;
    if (!engine || !selected) return false;
    const matches = enumerate(engine)?.filter(entry => sameOption(entry.option, selected));
    if (!this.owns(review) || review.selected !== selected || review.voiceEpoch !== epoch || this.ticket || this.retiring) return false;
    if (matches?.length !== 1) { this.refreshReview(review, voiceChanged); return false; }
    const voice = matches[0].voice;
    if (!idle(engine)) { this.present(review, 'review', queueBusy); return false; }
    let ticket: Ticket | undefined;
    try {
      // Bind the chosen engine method before the final ownership check.
      const speak = engine.speak.bind(engine);
      if (!this.owns(review) || review.selected !== selected || review.voiceEpoch !== epoch ||
          this.ticket || this.retiring || !sameOption(optionFor(voice), selected)) return false;
      const utterance = this.backend.utterance(review.text);
      utterance.voice = voice;
      utterance.lang = selected.lang;
      if (utterance.text !== review.text || utterance.voice !== voice || utterance.lang !== selected.lang)
        throw Error('Exact utterance unavailable.');
      const now = this.backend.now();
      if (!Number.isFinite(now)) throw Error('Speech clock unavailable.');
      if (!this.owns(review) || review.selected !== selected || review.voiceEpoch !== epoch || this.ticket || this.retiring) return false;
      ticket = { review, engine, option: selected, voice, utterance,
        requested: false, started: false, startDeadline: now + READ_ALOUD_START_MS,
        deadline: now + READ_ALOUD_TOTAL_MS, lastClock: now };
      const owned = ticket;
      this.ticket = owned;
      utterance.onstart = () => {
        if (!owned.requested || !this.validTicket(owned, true)) return;
        if (owned.started) return;
        owned.started = true;
        this.present(review, 'speaking', 'Browser reported that the selected local voice started.', owned);
        this.arm(owned);
      };
      utterance.onend = () => {
        if (!owned.requested || !this.validTicket(owned, false)) return;
        this.finish(owned, owned.started ? 'finished' : 'failed', owned.started
          ? 'Browser reported that read aloud finished.' : failed, false);
      };
      utterance.onerror = () => {
        if (owned.requested) this.finish(owned, 'failed', failed, false);
      };
      utterance.onpause = utterance.onresume = () => {
        if (owned.requested) this.finish(owned, 'failed', failed, true);
      };
      this.present(review, 'starting', 'Starting browser read aloud…', owned);
      if (!this.validTicket(owned, false) || !idle(engine) || review.selected !== selected ||
          review.voiceEpoch !== epoch || !this.owns(review)) {
        this.finish(owned, 'failed', queueBusy, false); return false;
      }
      this.arm(owned);
      if (!idle(engine) || !this.validTicket(owned, false) || review.selected !== selected ||
          review.voiceEpoch !== epoch || this.retiring || this.ticket !== owned || !this.owns(review) || this.ticket !== owned) {
        this.finish(owned, 'failed', queueBusy, false); return false;
      }
      owned.requested = true;
      speak(utterance);
      return true;
    } catch {
      if (ticket) this.finish(ticket, 'failed', failed, ticket.requested);
      else this.present(review, 'failed', failed);
      return false;
    }
  }
}
