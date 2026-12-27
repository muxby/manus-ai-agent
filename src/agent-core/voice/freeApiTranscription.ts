// Optional manual dictation service. Nothing in the default agent tool loop
// calls this module. Don't replace this fixed endpoint with a configurable
// provider, an HTTP proxy, or a fallback from local Whisper.
export const FREEAPI_TRANSCRIPTION_URL = 'https://freeapi.pro/api/transcribe';
export const FREEAPI_TIMEOUT_MS = 60_000;
const MIN_WAV_BYTES = 44 + 16_000 / 4 * 2;
const MAX_WAV_BYTES = 44 + 16_000 * 30 * 2;
const MAX_RESPONSE_BYTES = 32_768;

export class FreeApiTranscriptionError extends Error {
  constructor(readonly code: 'recording' | 'unreachable' | 'rejected' | 'invalid' | 'too-large' | 'no-text', message: string) {
    super(message);
    this.name = 'FreeApiTranscriptionError';
  }
}

const invalidRecording = () => new FreeApiTranscriptionError('recording','The recording is not a supported bounded PCM WAV.');
const invalidResponse = () => new FreeApiTranscriptionError('invalid','FreeAPI returned an invalid transcription response.');

// An offer never grants transfer. A separate confirmation takes the single
// current clip, owner epoch and rendered receipt. Stale receipts cannot retire newer offers.
// Leaving the composer, discarding or cancellation revokes it synchronously.
export class FreeApiReviewConsent {
  private epoch = 0;
  private offered?: Readonly<{ clip: Blob; generation: number; receipt: number }>;
  offer(clip: Blob, generation: number): number {
    const receipt=++this.epoch;
    this.offered = Object.freeze({clip,generation,receipt});
    return receipt;
  }
  take(receipt: number|null|undefined, clip: Blob, generation: number): boolean {
    const offered = this.offered;
    if(!offered||offered.receipt!==receipt)return false;
    this.clear();
    return offered.clip === clip && offered.generation === generation;
  }
  clear(): void { this.offered = undefined; }
}

function checkedWav(bytes: Uint8Array): boolean {
  if (bytes.length < MIN_WAV_BYTES || bytes.length > MAX_WAV_BYTES || (bytes.length - 44) % 2 !== 0) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = (at: number, value: string) =>
    Array.from(value).every((ch,i)=>view.getUint8(at+i)===ch.charCodeAt(0));
  // Accept only the exact format produced by VoiceRecorder, not arbitrary
  // media/metadata chunks that might serialize additional data.
  return word(0,'RIFF') && view.getUint32(4,true)===bytes.length-8 &&
    word(8,'WAVE') && word(12,'fmt ') && view.getUint32(16,true)===16 &&
    view.getUint16(20,true)===1 && view.getUint16(22,true)===1 &&
    view.getUint32(24,true)===16_000 && view.getUint32(28,true)===32_000 &&
    view.getUint16(32,true)===2 && view.getUint16(34,true)===16 &&
    word(36,'data') && view.getUint32(40,true)===bytes.length-44;
}

function guard(signal: AbortSignal, owns: () => boolean): void {
  signal.throwIfAborted();
  if (!owns()) throw new DOMException('FreeAPI request ownership ended.','AbortError');
}

// Reject promptly even if a transport implementation does not settle after
// an abort. The operation itself also checks the exact owner before sending
// and after each awaited response; no retired result can be returned.
function waitWhileCurrent<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve,reject)=>{
    const abort = () => { signal.removeEventListener('abort',abort); reject(signal.reason); };
    signal.addEventListener('abort',abort,{once:true});
    if (signal.aborted) abort();
    void operation.then(value=>{
      signal.removeEventListener('abort',abort);
      if (!signal.aborted) resolve(value);
    },error=>{
      signal.removeEventListener('abort',abort);
      if (!signal.aborted) reject(error);
    });
  });
}

async function readTranscript(response: Response, signal: AbortSignal, owns: () => boolean): Promise<string> {
  const cancel = () => { void response.body?.cancel().catch(()=>{}); };
  try { guard(signal,owns); } catch (error) { cancel(); throw error; }
  if (response.redirected || response.url!==FREEAPI_TRANSCRIPTION_URL) {
    cancel(); throw invalidResponse();
  }
  if (!response.ok) {
    cancel();
    throw new FreeApiTranscriptionError('rejected','FreeAPI rejected the request. No transcript was accepted.');
  }
  const length = response.headers.get('content-length');
  if (length!==null && (!/^\d+$/.test(length) || Number(length)>MAX_RESPONSE_BYTES)) {
    cancel(); throw new FreeApiTranscriptionError('too-large','FreeAPI response is too large or has an invalid length.');
  }
  if (response.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase() !== 'application/json') {
    cancel(); throw invalidResponse();
  }
  const reader = response.body?.getReader();
  if (!reader) throw invalidResponse();
  const abortRead=()=>{void reader.cancel().catch(()=>{});};
  signal.addEventListener('abort',abortRead,{once:true});
  if(signal.aborted)abortRead();
  const decoder = new TextDecoder('utf-8',{fatal:true});
  let body='', bytes=0;
  try {
    for (;;) {
      guard(signal,owns);
      const part=await reader.read();
      guard(signal,owns);
      if (part.done) break;
      bytes+=part.value.byteLength;
      if(bytes>MAX_RESPONSE_BYTES)throw new FreeApiTranscriptionError('too-large','FreeAPI response is too large.');
      body+=decoder.decode(part.value,{stream:true});
    }
    const parsed:unknown=JSON.parse(body+decoder.decode());
    if (!parsed || typeof parsed!=='object' || Array.isArray(parsed) || !Object.hasOwn(parsed,'text')) throw invalidResponse();
    const raw=(parsed as {text:unknown}).text;
    if(typeof raw!=='string')throw invalidResponse();
    const text=raw.trim();
    if (!text || text.length>8_192 ||
        /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff\ud800-\udfff]/u.test(raw))
      throw new FreeApiTranscriptionError('no-text','FreeAPI did not return usable speech.');
    guard(signal,owns);
    return text;
  } catch(error) {
    guard(signal,owns);
    // Never echo arbitrary service errors/body fragments into the draft or UI.
    throw error instanceof FreeApiTranscriptionError ? error : invalidResponse();
  } finally {
    signal.removeEventListener('abort',abortRead);
    abortRead();
    reader.releaseLock();
  }
}

async function sendReviewedClip(wav: Blob, signal: AbortSignal, owns: () => boolean): Promise<string> {
  guard(signal,owns);
  if (wav.type!=='audio/wav' || wav.size<MIN_WAV_BYTES || wav.size>MAX_WAV_BYTES ||
      (wav.size-44)%2!==0) throw invalidRecording();
  let bytes:Uint8Array;
  try { bytes=new Uint8Array(await wav.arrayBuffer()); }
  catch { guard(signal,owns);throw invalidRecording(); }
  guard(signal,owns);
  if (bytes.byteLength!==wav.size || !checkedWav(bytes)) throw invalidRecording();
  let binary='';
  for(let i=0;i<bytes.length;i+=16_384) binary+=String.fromCharCode(...bytes.subarray(i,i+16_384));
  const body=JSON.stringify({
    audio:'data:audio/wav;base64,'+btoa(binary), filename:'dictation.wav',
    mime:'audio/wav',language:'auto',model:'turbo',
  });
  bytes.fill(0);binary=''; // release mutable encoding copies; this is not an erasure guarantee
  guard(signal,owns); // exact current reviewed Blob/owner immediately before transport
  let response:Response;
  try {
    response=await fetch(FREEAPI_TRANSCRIPTION_URL,{
      method:'POST',mode:'cors',headers:{'Content-Type':'application/json'},
      body,signal,credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
    });
  } catch {
    guard(signal,owns);
    throw new FreeApiTranscriptionError('unreachable','Could not reach FreeAPI. A network, CORS, or redirect restriction may have blocked the request.');
  }
  return readTranscript(response,signal,owns);
}

// The caller owns the fixed timeout and passes the exact request/recording
// guard. There is no service availability probe, retry, or local fallback.
export function transcribeWithFreeApi(wav: Blob, signal: AbortSignal, owns: () => boolean): Promise<string> {
  return waitWhileCurrent(sendReviewedClip(wav,signal,owns),signal);
}
