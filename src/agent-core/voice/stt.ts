// Manual capture and fixed local Whisper only. Optional FreeAPI transcription has its own explicit review/consent path.
export const VOICE_ORIGIN = 'http://127.0.0.1:8178';
export const MAX_SECONDS = 30;
const SAMPLE_RATE = 16_000;
const MAX_FRAMES = SAMPLE_RATE * MAX_SECONDS;
const MAX_MIC_SETUP_MS = 15_000;
export const MICROPHONE_ENDED = 'Microphone disconnected or access ended. Recording discarded; your draft is unchanged.';
const workletUrl = new URL('./pcm-capture.js?no-inline', import.meta.url).href;

export type VoiceAvailability = {available:true} | {available:false; reason:string};

// Passive host capability check only: no microphone permission, device
// enumeration, AudioContext creation or network request.
export function voiceCaptureAvailability(): VoiceAvailability {
  if (typeof window === 'undefined' || typeof navigator === 'undefined' || window.isSecureContext === false)
    return {available:false,reason:'Microphone dictation requires a supported secure app window.'};
  if (typeof navigator.mediaDevices?.getUserMedia !== 'function' ||
      typeof window.AudioContext !== 'function' || typeof window.AudioWorkletNode !== 'function')
    return {available:false,reason:'Microphone recording APIs are not available in this app window.'};
  return {available:true};
}

// Fixed setup-stage errors keep browser/device exception details out of the
// assistant/UI while telling the user which local capture step failed.
const captureSetupMessages = {
  'context-create': 'Audio capture could not initialize the required 16 kHz audio context. Your draft is unchanged.',
  'context-resume': 'The audio context could not start. Check audio output availability, then try again. Your draft is unchanged.',
  'input-request': 'The microphone request failed before capture. Check microphone access, then try again. Your draft is unchanged.',
  'track-setup': 'The microphone track could not be initialized. Your draft is unchanged.',
  'worklet-load': 'The recording audio processor could not be loaded. Your draft is unchanged.',
  'graph-connect': 'The recording audio graph could not start. Your draft is unchanged.',
} as const;
export type VoiceCaptureSetupStage = keyof typeof captureSetupMessages;
export class VoiceCaptureSetupError extends Error {
  constructor(readonly stage: VoiceCaptureSetupStage) {
    super(captureSetupMessages[stage]);
    this.name='VoiceCaptureSetupError';
  }
}
const knownMicrophoneNames = new Set(['NotAllowedError','NotFoundError','OverconstrainedError','NotReadableError','AbortError']);
const inputRequestMessages = {
  SecurityError: 'Microphone access was blocked by a browser security restriction. Your draft is unchanged.',
  InvalidStateError: 'This app window could not start microphone access in its current state. Your draft is unchanged.',
  TypeError: 'The browser rejected the microphone request. Check app microphone support, then try again. Your draft is unchanged.',
  NotSupportedError: 'This browser or platform does not support the requested microphone capture. Your draft is unchanged.',
  UnknownError: 'The browser reported an unknown microphone request failure. Your draft is unchanged.',
  TimeoutError: 'The browser timed out requesting microphone access. Your draft is unchanged.',
} as const;
export type VoiceInputRequestCode=keyof typeof inputRequestMessages;
export class VoiceInputRequestError extends Error {
  constructor(readonly code:VoiceInputRequestCode){
    super(inputRequestMessages[code]);this.name='VoiceInputRequestError';
  }
}
function browserExceptionName(error:unknown):string|undefined {
  // Native browser promises can reject with a different realm's Error or a
  // DOMException subclass. Classify only a fixed property, never its message,
  // constraint, device label, or arbitrary text from the browser.
  if((typeof error==='object'&&error!==null)||typeof error==='function'){
    try{
      const name=(error as {name?:unknown}).name;
      if(typeof name==='string')return name;
    }catch{/* nonstandard exception; fall back to the fixed setup stage */}
  }
  return undefined;
}
function captureSetupFailure(stage:VoiceCaptureSetupStage, error:unknown):Error {
  // Only a rejection of the actual getUserMedia call is an input-request
  // error. Context/worklet/graph failures can share DOMException names but
  // must not imply a microphone permission/device failure or trigger a probe.
  if(stage==='input-request'){
    const name=browserExceptionName(error);
    if(name&&knownMicrophoneNames.has(name))
      return new DOMException('Microphone setup did not finish.',name);
    if(name&&Object.hasOwn(inputRequestMessages,name))
      return new VoiceInputRequestError(name as VoiceInputRequestCode);
  }
  return new VoiceCaptureSetupError(stage);
}
export function voiceRecordingProblem(error:unknown):string {
  if(error instanceof VoiceInputRequestError&&Object.hasOwn(inputRequestMessages,error.code))
    return inputRequestMessages[error.code];
  if(error instanceof VoiceCaptureSetupError && Object.hasOwn(captureSetupMessages,error.stage))
    return captureSetupMessages[error.stage];
  if(error instanceof DOMException){
    if(error.name==='NotAllowedError')return 'Microphone permission was denied. Your draft is unchanged.';
    if(error.name==='NotFoundError'||error.name==='OverconstrainedError')return 'No compatible microphone is available. Check your input device.';
    if(error.name==='NotReadableError'||error.name==='AbortError')return 'Could not start the microphone. Check whether it is in use, then try again.';
  }
  const safeMessages=[MICROPHONE_ENDED,'Microphone setup took too long. Try recording again.','This device cannot capture the required 16 kHz audio.','The recording was too short. Try again.','No audible input was recorded. Check your microphone.'];
  if(error instanceof Error&&safeMessages.includes(error.message))return error.message;
  return 'Microphone capture could not finish. Your draft is unchanged.';
}

export class SpeechServiceError extends Error {
  constructor(readonly code: 'loading'|'not-ready'|'denied'|'unreachable'|'invalid'|'too-large'|'no-text', message: string) {
    super(message);
    this.name='SpeechServiceError';
  }
}
const invalidResponse = () => new SpeechServiceError('invalid','The local speech service returned an invalid response.');
async function localJson(path: '/health' | '/inference', init: RequestInit, limit: number): Promise<Record<string, unknown>> {
  init.signal?.throwIfAborted();
  let response: Response;
  try {
    response = await fetch(VOICE_ORIGIN + path, {
      ...init, redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
    });
  } catch {
    init.signal?.throwIfAborted();
    throw new SpeechServiceError('unreachable','Could not reach the fixed local speech endpoint. Redirects are blocked.');
  }
  if (!response.ok || response.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase() !== 'application/json') {
    void response.body?.cancel().catch(()=>{});
    if (response.status===503) throw new SpeechServiceError('loading','The speech model is still loading. Check again when ready.');
    if (response.status===401 || response.status===403)
      throw new SpeechServiceError('denied','The local speech service denied the request. Check its local Origin policy.');
    throw invalidResponse();
  }
  if (Number(response.headers.get('content-length'))>limit) {
    void response.body?.cancel().catch(()=>{});
    throw new SpeechServiceError('too-large','Local speech response is too large.');
  }
  const reader = response.body?.getReader();
  if (!reader) throw invalidResponse();
  const decoder = new TextDecoder('utf-8',{fatal:true});
  let text = '', bytes = 0;
  try {
    for (;;) {
      init.signal?.throwIfAborted();
      const part = await reader.read();
      init.signal?.throwIfAborted();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > limit) throw new SpeechServiceError('too-large','Local speech response is too large.');
      text += decoder.decode(part.value, { stream: true });
    }
    const parsed: unknown = JSON.parse(text + decoder.decode());
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw invalidResponse();
    return parsed as Record<string, unknown>;
  } catch(error) {
    init.signal?.throwIfAborted();
    // Never surface raw parser errors or untrusted service response fragments.
    throw error instanceof SpeechServiceError ? error : invalidResponse();
  } finally {
    void reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

export async function checkSpeechService(signal: AbortSignal): Promise<void> {
  const result = await localJson('/health', { method: 'GET', signal }, 1024);
  if (result?.status !== 'ok') throw new SpeechServiceError('not-ready','Start whisper-server with a loaded model first.');
}

export async function transcribeLocally(wav: Blob, signal: AbortSignal): Promise<string> {
  const body = new FormData();
  body.append('file', wav, 'dictation.wav');
  body.append('response_format', 'json');
  const result = await localJson('/inference', { method: 'POST', body, signal }, 32_768);
  const text = typeof result?.text === 'string' ? result.text.trim() : '';
  if (!text || text.length > 8_192 ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(text))
    throw new SpeechServiceError('no-text','No usable speech was recognized. Try recording again.');
  return text;
}

function encodeWav(chunks: Float32Array[], frames: number): Blob {
  if (frames < SAMPLE_RATE / 4) throw new Error('The recording was too short. Try again.');
  const bytes = new ArrayBuffer(44 + frames * 2), v = new DataView(bytes);
  const word = (at: number, word: string) => { for (let i = 0; i < word.length; i++) v.setUint8(at + i, word.charCodeAt(i)); };
  word(0, 'RIFF'); v.setUint32(4, 36 + frames * 2, true); word(8, 'WAVE'); word(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, SAMPLE_RATE, true); v.setUint32(28, SAMPLE_RATE * 2, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true); word(36, 'data'); v.setUint32(40, frames * 2, true);
  let index = 44, power = 0;
  for (const chunk of chunks) for (const sample of chunk) {
    const value = Math.max(-1, Math.min(1, sample));
    power += value * value;
    v.setInt16(index, Math.round(value * (value < 0 ? 32768 : 32767)), true);
    index += 2;
  }
  if (Math.sqrt(power / frames) < 0.0002) throw new Error('No audible input was recorded. Check your microphone.');
  return new Blob([bytes], { type: 'audio/wav' });
}

export class VoiceRecorder {
  private ctx?: AudioContext;
  private stream?: MediaStream;
  private node?: AudioWorkletNode;
  private chunks: Float32Array[] = [];
  private count = 0;
  private cancelled = false;
  private stopPendingStart?: (error: Error) => void;
  private detachEnded?: () => void;

  async start(onLimit: () => void, onInterrupted: (error: Error) => void = () => {}): Promise<void> {
    const availability=voiceCaptureAvailability();
    if (availability.available===false) throw new Error(availability.reason);
    if (this.cancelled || this.stopPendingStart || this.ctx) throw new Error('Cannot start this recording.');
    let deadline!: ReturnType<typeof setTimeout>;
    const interrupted = new Promise<never>((_, reject) => {
      this.stopPendingStart = reject;
      // Once the browser grants a track, resume/worklet setup can still hang.
      // Bound the whole pending setup; the normal record timer starts later.
      deadline = setTimeout(() => reject(new Error('Microphone setup took too long. Try recording again.')), MAX_MIC_SETUP_MS);
    });
    try {
      await Promise.race([this.initializeCapture(onLimit, onInterrupted), interrupted]);
    } catch (error) {
      this.cancel();
      throw error;
    } finally {
      clearTimeout(deadline);
      this.stopPendingStart = undefined;
    }
  }

  private async initializeCapture(onLimit: () => void, onInterrupted: (error: Error) => void): Promise<void> {
    let ctx:AudioContext;
    try { ctx=this.ctx=new AudioContext({sampleRate:SAMPLE_RATE}); }
    catch(error){throw captureSetupFailure('context-create',error);}
    // Initiate resume during the explicit Record gesture, before the permission prompt.
    let resumed:Promise<void>;
    try { resumed=ctx.resume(); }
    catch(error){throw captureSetupFailure('context-resume',error);}
    void resumed.catch(() => {});
    let stream:MediaStream;
    try { stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1}}); }
    catch(error){throw captureSetupFailure('input-request',error);}
    if (this.cancelled) {
      // getUserMedia can resolve even after we timed out or closed the UI.
      stream.getTracks().forEach(track => track.stop());
      throw new DOMException('Recording cancelled.', 'AbortError');
    }
    this.stream = stream;
    let tracks:MediaStreamTrack[];
    try { tracks=stream.getAudioTracks(); }
    catch(error){throw captureSetupFailure('track-setup',error);}
    if (!tracks.length || tracks.some(track => track.readyState !== 'live')) throw new Error(MICROPHONE_ENDED);
    const ended = () => {
      if (this.cancelled) return;
      const error = new Error(MICROPHONE_ENDED);
      // Reject an unfinished setup and drop every frame immediately. Also
      // notify the owner: a track can end after initialization resolves but
      // before its caller has entered the recording state.
      this.stopPendingStart?.(error);
      this.cancel();
      onInterrupted(error);
    };
    this.detachEnded = () => tracks.forEach(track => track.removeEventListener('ended', ended));
    try { tracks.forEach(track => track.addEventListener('ended', ended, {once:true})); }
    catch(error){throw captureSetupFailure('track-setup',error);}
    // Check again after subscribing so a track already revoked while setup
    // was pending cannot leave the recorder falsely active.
    if (tracks.some(track => track.readyState !== 'live')) ended();
    try { await resumed; }
    catch(error){throw captureSetupFailure('context-resume',error);}
    if (this.cancelled) throw new DOMException('Recording cancelled.', 'AbortError');
    try { await ctx.audioWorklet.addModule(workletUrl); }
    catch(error){throw captureSetupFailure('worklet-load',error);}
    if (this.cancelled) throw new DOMException('Recording cancelled.', 'AbortError');
    if (ctx.sampleRate !== SAMPLE_RATE) throw new Error('This device cannot capture the required 16 kHz audio.');
    try {
      const node = this.node = new AudioWorkletNode(ctx, 'manus-local-dictation', { channelCount: 1, channelCountMode: 'explicit' });
      node.port.onmessage = ({ data }) => {
        if (this.cancelled || !(data instanceof Float32Array)) return;
        const len = Math.min(MAX_FRAMES - this.count, data.length);
        if (len <= 0) return;
        this.chunks.push(data.subarray(0, len)); this.count += len;
        if (this.count === MAX_FRAMES) onLimit();
      };
      ctx.createMediaStreamSource(stream).connect(node);
      node.connect(ctx.destination); // The worklet only copies its input to the message port; its output is silence.
    }catch(error){throw captureSetupFailure('graph-connect',error);}
  }

  stop(): Blob {
    try {
      // A device can end before its DOM event is delivered. Never publish a
      // partial capture from a track that's already ended.
      const tracks = this.stream?.getAudioTracks();
      if (this.cancelled || !tracks?.length || tracks.some(track => track.readyState !== 'live'))
        throw new Error(MICROPHONE_ENDED);
      return encodeWav(this.chunks, this.count);
    }
    finally { this.cancel(); }
  }

  cancel(): void {
    this.cancelled = true;
    const interrupt = this.stopPendingStart; this.stopPendingStart = undefined;
    interrupt?.(new DOMException('Recording cancelled.', 'AbortError'));
    // Remove our event handler before stopping tracks ourselves.
    this.detachEnded?.(); this.detachEnded = undefined;
    this.stream?.getTracks().forEach(track => track.stop()); this.stream = undefined;
    if (this.node) { this.node.port.onmessage = null; this.node.port.close(); this.node.disconnect(); this.node = undefined; }
    if (this.ctx && this.ctx.state !== 'closed') void this.ctx.close().catch(() => {});
    this.ctx = undefined;
    this.chunks = []; this.count = 0;
  }
}
