import type { Message, ProviderTokenUsage, StreamChunk } from '../types';
import { geminiUsage, sameUsage } from './providerUsage';
import { cloudCredentialEndpoint } from '../../providers/cloudCredentialEndpoint';

const maxEvent = 1_048_576, maxResponse = 8_388_608;
const invalid = () => new Error('Invalid Gemini streaming response.');
const checkSignal = (signal: AbortSignal) => {
  if (signal.aborted) throw new DOMException('Gemini request cancelled or timed out.', 'AbortError');
};

// SSE framing: tolerate split UTF-8, CR/LF/CRLF, comments and multi-line data.
// Bound each frame and the whole response; don't log upstream payloads on error.
async function* eventData(body: ReadableStream<Uint8Array>, signal: AbortSignal): AsyncGenerator<string> {
  const reader = body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  let lineParts: string[] = [], data: string[] = [], bytes = 0, frameChars = 0, afterCR = false;
  try {
    for (;;) {
      checkSignal(signal);
      const { value, done } = await reader.read().catch(() => { checkSignal(signal); throw invalid(); });
      checkSignal(signal);
      bytes += value?.byteLength ?? 0;
      if (bytes > maxResponse) throw new Error('Gemini response exceeded the size limit.');
      let piece: string;
      try { piece = done ? decoder.decode() : decoder.decode(value, { stream: true }); }
      catch { throw invalid(); }
      if (piece) {
        const cutLF = afterCR && piece.startsWith('\n');
        afterCR = piece.endsWith('\r');
        const lines = (cutLF ? piece.slice(1) : piece).split(/\r\n|[\r\n]/);
        for (let i = 0; i < lines.length; i++) {
          const segment = lines[i];
          frameChars += segment.length;
          if (frameChars > maxEvent) throw new Error('Gemini event exceeded the size limit.');
          if (segment) lineParts.push(segment);
          if (i === lines.length - 1) continue;
          const line = lineParts.join(''); lineParts = [];
          if (!line) {
            const payload = data.join('\n'); data = []; frameChars = 0;
            if (payload) yield payload;
          } else {
            if (++frameChars > maxEvent) throw new Error('Gemini event exceeded the size limit.');
            if (line === 'data' || line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
          }
        }
      }
      if (done) {
        if (lineParts.length || data.length) throw invalid();
        return;
      }
    }
  } finally {
    signal.removeEventListener('abort', cancel); cancel(); reader.releaseLock();
  }
}

// Text-only streamGenerateContent REST contract; no remote model ID lookup.
// https://ai.google.dev/api/generate-content#method:-models.streamgeneratecontent
export async function* streamGemini(
  apiKey: string, base: string, model: string, messages: Message[], stop?: string[], callerSignal?: AbortSignal,
): AsyncGenerator<StreamChunk> {
  const origin = cloudCredentialEndpoint('google', base);
  const id = model.replace(/^models\//, '');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id)) throw new Error('Select a supported Gemini model ID.');
  if (!apiKey) throw new Error('No Gemini API key is configured.');
  const deadline = AbortSignal.timeout(120_000);
  const signal = callerSignal ? AbortSignal.any([callerSignal, deadline]) : deadline;
  checkSignal(signal);
  const system = messages.find(m => m.role === 'system')?.content;
  // Preserve the previous SDK adapter's marshaling and stop behavior.
  const text = messages.filter(m => m.role !== 'system').map(m => m.role+': '+m.content).join('\n\n');
  let response: Response;
  try {
    response = await fetch(origin+'/v1beta/models/'+id+':streamGenerateContent?alt=sse', {
      method: 'POST', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal,
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text }] }],
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        ...(stop?.length ? { generationConfig: { stopSequences: stop } } : {}) }),
    });
  } catch { checkSignal(signal); throw new Error('Could not reach the official Gemini endpoint without redirects.'); }
  if (!response.ok || response.redirected || !response.body ||
      response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'text/event-stream') {
    void response.body?.cancel().catch(() => {});
    if (!response.ok) throw new Error('Gemini returned HTTP '+response.status+'.');
    throw invalid();
  }
  let completed = false, wroteText = false, invalidUsage = false;
  let finalUsage:ProviderTokenUsage|undefined;
  const observeUsage=(value:unknown)=>{
    if (!completed || value===undefined) return;
    const current=geminiUsage(value);
    if (!current || (finalUsage && !sameUsage(finalUsage,current))) invalidUsage=true;
    else finalUsage=current;
  };
  for await (const data of eventData(response.body, signal)) {
    let chunk;
    try { chunk = JSON.parse(data); } catch { throw invalid(); }
    if (!chunk || typeof chunk !== 'object' || Array.isArray(chunk)) throw invalid();
    if (chunk.error || chunk.promptFeedback?.blockReason) throw new Error('Gemini did not complete the generation.');
    if (chunk.candidates != null && !Array.isArray(chunk.candidates)) throw invalid();
    const candidate = chunk.candidates?.[0];
    if (!candidate) {observeUsage(chunk.usageMetadata);continue;} // Usage-only records carry no answer text.
    if (completed) throw invalid();
    if (candidate.finishReason && !['STOP','MAX_TOKENS'].includes(candidate.finishReason)) {
      throw new Error('Gemini did not complete the generation.');
    }
    const parts = candidate.content?.parts ?? [];
    if (!Array.isArray(parts)) throw invalid();
    for (const part of parts) {
      if (typeof part?.text === 'string' && part.text && !part.thought) {
        wroteText = true; yield { type: 'text', text: part.text };
      }
    }
    if (candidate.finishReason) completed = true;
    observeUsage(chunk.usageMetadata);
  }
  if (!completed || !wroteText) throw new Error('Gemini stream ended without a completed text response.');
  checkSignal(signal);
  if (finalUsage && !invalidUsage) yield {type:'usage',usage:finalUsage};
}
