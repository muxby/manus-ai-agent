// Separate opt-in renderer path for one reviewed still. No native IPC,
// model registry, agent tools or automatic fallback. Browser CORS applies.
export const FREEAPI_VISION_ENDPOINT = 'https://freeapi.pro/api/imgchat';
export const FREEAPI_MAX_QUESTION_CHARS = 1024;
const MAX_PNG_BYTES = 3_000_000;
const MAX_BODY_BYTES = 4_020_000;
const MAX_RESPONSE_BYTES = 65_536;
const MAX_RESPONSE_CHARS = 8192;
const REQUEST_TIMEOUT_MS = 60_000;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let crc = n;
  for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  return crc >>> 0;
});

export class FreeApiVisionError extends Error {}
const unavailable = () => new FreeApiVisionError('FreeAPI analysis is unavailable in this host. No retry or alternative service was requested.');
const invalidImage = () => new FreeApiVisionError('The bounded snapshot could not be prepared for review.');
const invalidReply = () => new FreeApiVisionError('FreeAPI did not return a supported bounded text response.');
const cancelled = () => new DOMException('Analysis cancelled.', 'AbortError');

function safeText(value: string) {
  // Allow ordinary multilingual text, tab and line breaks; refuse hidden
  // directional controls, control codes and malformed surrogate pairs.
  if (/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/.test(value)) return false;
  for (const char of value) {
    if (char.length === 1 && char.charCodeAt(0) >= 0xd800 && char.charCodeAt(0) <= 0xdfff) return false;
  }
  return true;
}

export function freeApiQuestion(value: string): string | null {
  if (typeof value !== 'string' || value.length > FREEAPI_MAX_QUESTION_CHARS || !safeText(value)) return null;
  const question = value.trim();
  return question && new TextEncoder().encode(question).byteLength <= 4096 ? question : null;
}

function boundedSize(width: number, height: number) {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) &&
    width > 0 && width <= 960 && height > 0 && height <= 640;
}

// Canvas encodes fresh pixels, not the original file. Retain only IHDR,
// contiguous IDAT and IEND; remove ancillary metadata (never accept APNG).
// The exact resulting PNG is what is later rendered for review and sent.
function sanitizeCanvasPng(buffer: ArrayBuffer, width: number, height: number): Blob {
  if (buffer.byteLength < 58 || buffer.byteLength > MAX_PNG_BYTES || !boundedSize(width, height)) throw invalidImage();
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  if (!PNG_SIGNATURE.every((value, i) => bytes[i] === value)) throw invalidImage();
  const pieces: Uint8Array[] = [bytes.subarray(0, 8)];
  let offset = 8, dataBytes = 0, seenData = false, endedData = false;
  for (let count = 0; count < 4096 && bytes.length - offset >= 12; count++) {
    const length = view.getUint32(offset);
    if (length > bytes.length - offset - 12) throw invalidImage();
    const kind = view.getUint32(offset + 4);
    const data = offset + 8, end = data + length, next = end + 4;
    let crc = 0xffffffff;
    for (let i = offset + 4; i < end; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255];
    if (((crc ^ 0xffffffff) >>> 0) !== view.getUint32(end)) throw invalidImage();
    if (count === 0) {
      if (kind !== 0x49484452 || length !== 13 || view.getUint32(data) !== width || view.getUint32(data + 4) !== height ||
          bytes[data + 8] !== 8 || ![2, 6].includes(bytes[data + 9]) ||
          bytes[data + 10] !== 0 || bytes[data + 11] !== 0 || ![0, 1].includes(bytes[data + 12])) throw invalidImage();
      pieces.push(bytes.subarray(offset, next));
    } else if (kind === 0x49444154) {
      if (endedData) throw invalidImage();
      seenData = true; dataBytes += length;
      pieces.push(bytes.subarray(offset, next));
    } else if (kind === 0x49454e44) {
      if (length !== 0 || !dataBytes || next !== bytes.length) throw invalidImage();
      pieces.push(bytes.subarray(offset, next));
      // Copy only the reviewed PNG structure into its immutable Blob.
      const output = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.byteLength, 0));
      let pos = 0;
      for (const piece of pieces) { output.set(piece, pos); pos += piece.byteLength; }
      return new Blob([output.buffer], { type: 'image/png' });
    } else {
      // Refuse unrecognized critical chunks and all animation chunks. All
      // other ancillary chunks are omitted, including text/EXIF/profile.
      if (!(bytes[offset + 4] & 0x20) || [0x6163544c, 0x6663544c, 0x66644154].includes(kind)) throw invalidImage();
      if (seenData) endedData = true;
    }
    offset = next;
  }
  throw invalidImage();
}

export type FreeApiStill = Readonly<{ blob: Blob; width: number; height: number }>;
const preparedStills = new WeakSet<FreeApiStill>();

function encodeCanvas(canvas: HTMLCanvasElement, signal: AbortSignal): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const abort = () => finish(cancelled());
    const timer = setTimeout(() => finish(invalidImage()), 10_000);
    let settled = false;
    function finish(result: Blob | Error) {
      if (settled) return;
      settled = true; clearTimeout(timer); signal.removeEventListener('abort', abort);
      if (result instanceof Blob) resolve(result); else reject(result);
    }
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) { abort(); return; }
    try {
      canvas.toBlob(blob => finish(blob ?? invalidImage()), 'image/png');
    } catch { finish(invalidImage()); }
  });
}

function readEncodedPng(blob: Blob, signal: AbortSignal): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const abort = () => finish(cancelled());
    const timer = setTimeout(() => finish(invalidImage()), 10_000);
    function finish(result: ArrayBuffer | Error) {
      if (settled) {
        if (result instanceof ArrayBuffer) new Uint8Array(result).fill(0);
        return;
      }
      settled = true; clearTimeout(timer); signal.removeEventListener('abort', abort);
      if (result instanceof ArrayBuffer) resolve(result); else reject(result);
    }
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) { abort(); return; }
    try { void blob.arrayBuffer().then(finish, () => finish(invalidImage())); }
    catch { finish(invalidImage()); }
  });
}

export async function prepareFreeApiStill(canvas: HTMLCanvasElement, signal: AbortSignal): Promise<FreeApiStill> {
  const { width, height } = canvas;
  if (!boundedSize(width, height)) throw invalidImage();
  signal.throwIfAborted();
  const encoded = await encodeCanvas(canvas, signal);
  signal.throwIfAborted();
  if (encoded.type !== 'image/png' || encoded.size < 58 || encoded.size > MAX_PNG_BYTES) throw invalidImage();
  const buffer = await readEncodedPng(encoded, signal);
  try {
    signal.throwIfAborted();
    if (canvas.width !== width || canvas.height !== height || buffer.byteLength !== encoded.size) throw invalidImage();
    const still = Object.freeze({ blob: sanitizeCanvasPng(buffer, width, height), width, height });
    preparedStills.add(still);
    return still;
  } finally {
    new Uint8Array(buffer).fill(0);
  }
}

export function forgetFreeApiStill(still: FreeApiStill | null | undefined) {
  if (still) preparedStills.delete(still);
}

async function readVisionReply(response: Response, signal: AbortSignal): Promise<string> {
  if (response.status !== 200 || response.redirected || response.url !== FREEAPI_VISION_ENDPOINT ||
      !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') || !response.body) {
    void response.body?.cancel().catch(() => {});
    throw invalidReply();
  }
  const length = response.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_RESPONSE_BYTES)) {
    void response.body.cancel().catch(() => {});
    throw invalidReply();
  }
  const bytes = new Uint8Array(MAX_RESPONSE_BYTES);
  const reader = response.body.getReader();
  let offset = 0, complete = false;
  const abortRead = () => { if (!complete) void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', abortRead, { once: true });
  if (signal.aborted) abortRead();
  try {
    for (let count = 0; count < 8192; count++) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) { complete = true; break; }
      if (!value?.byteLength || value.byteLength > bytes.length - offset) throw invalidReply();
      bytes.set(value, offset); offset += value.byteLength;
    }
    if (!complete) throw invalidReply();
    let parsed: unknown;
    try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, offset))); }
    catch { throw invalidReply(); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
        Object.keys(parsed).sort().join(',') !== 'response,success') throw invalidReply();
    const { success, response: answer } = parsed as { success: unknown; response: unknown };
    if (success !== true || typeof answer !== 'string' || !answer.trim() ||
        answer.length > MAX_RESPONSE_CHARS || !safeText(answer)) throw invalidReply();
    return answer;
  } finally {
    signal.removeEventListener('abort', abortRead);
    bytes.fill(0);
    if (!complete) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

// One outstanding request across preview instances. A cancelled old request
// keeps this slot until it actually settles; it cannot release a newer slot.
let pendingRequest: symbol | null = null;

export async function requestFreeApiVision(
  still: FreeApiStill, question: string, signal: AbortSignal, stillApproved: () => boolean,
): Promise<string> {
  if (!stillApproved() || signal.aborted || !preparedStills.has(still) || freeApiQuestion(question) !== question) throw cancelled();
  // The explicit confirmation is consumed even when a previous operation has
  // not settled yet. Another attempt requires a fresh local review.
  preparedStills.delete(still);
  if (pendingRequest) throw new FreeApiVisionError('A previous analysis is still finishing. Review the still again to make a new request.');
  const owner = Symbol();
  pendingRequest = owner;
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => { if (!controller.signal.aborted) { timedOut = true; controller.abort(); } }, REQUEST_TIMEOUT_MS);
  function verify() {
    controller.signal.throwIfAborted();
    if (signal.aborted || !stillApproved() || pendingRequest !== owner) throw cancelled();
  }
  // The inner operation owns the network lease until it actually settles;
  // the caller can stop waiting immediately even on a noncompliant host.
  const work = (async () => {
    try {
      verify();
      const bytes = new Uint8Array(await still.blob.arrayBuffer());
      let base64 = '';
      try {
        verify();
        if (bytes.byteLength !== still.blob.size || bytes.byteLength > MAX_PNG_BYTES) throw invalidImage();
        let binary = '';
        for (let position = 0; position < bytes.length; position += 16384) {
          binary += String.fromCharCode(...bytes.subarray(position, position + 16384));
        }
        base64 = btoa(binary);
      } finally { bytes.fill(0); }
      const body = JSON.stringify({ userPrompt: question, image: 'data:image/png;base64,' + base64 });
      base64 = '';
      if (new TextEncoder().encode(body).byteLength > MAX_BODY_BYTES) throw invalidImage();
      verify(); // exact still, reviewed question and live owner immediately before the only POST.
      const response = await fetch(FREEAPI_VISION_ENDPOINT, {
        method: 'POST', mode: 'cors', credentials: 'omit', redirect: 'error',
        cache: 'no-store', referrerPolicy: 'no-referrer', keepalive: false,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body, signal: controller.signal,
      });
      try { verify(); }
      catch (error) { void response.body?.cancel().catch(() => {}); throw error; }
      const answer = await readVisionReply(response, controller.signal);
      verify();
      return answer;
    } catch (error) {
      if (timedOut) throw new FreeApiVisionError('FreeAPI analysis timed out. It may already have received the still and question.');
      if (signal.aborted || !stillApproved()) throw cancelled();
      if (error instanceof FreeApiVisionError) throw error;
      throw unavailable();
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      if (pendingRequest === owner) pendingRequest = null;
    }
  })();
  return new Promise<string>((resolve, reject) => {
    const signal = controller.signal;
    const stop = () => reject(timedOut
      ? new FreeApiVisionError('FreeAPI analysis timed out. It may already have received the still and question.')
      : cancelled());
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
    // Always observe inner completion, even if this UI is already retired.
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}
