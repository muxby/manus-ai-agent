import type { ProviderTokenUsage, StreamChunk } from '../types';
import { completedTokenUsage } from './providerUsage';

const maxRecordBytes = 1024 * 1024;
const completionGraceMs = 2_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Ollama returns newline-delimited JSON. Frame and bound each record by bytes,
// regardless of where fetch split the stream or how UTF-8 characters are encoded.
export async function* readOllamaResponse(response: Response): AsyncGenerator<StreamChunk> {
  if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}`);
  if (!response.body) throw new Error('Ollama returned no response body');
  const reader = response.body.getReader();
  // Handle a single optional BOM explicitly at the beginning of the stream.
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let buffer = '';
  let recordBytes = 0;
  let firstLine = true;
  let completionDeadline: number | undefined;
  let finalUsage: ProviderTokenUsage | undefined;
  let wroteText=false;

  function decode(bytes?: Uint8Array): string {
    try {
      return bytes ? decoder.decode(bytes, { stream: true }) : decoder.decode();
    } catch {
      throw new Error('Invalid UTF-8 in Ollama stream');
    }
  }

  function append(bytes: Uint8Array): void {
    recordBytes += bytes.length;
    if (recordBytes > maxRecordBytes) throw new Error('Ollama record exceeded the size limit');
    buffer += decode(bytes);
  }

  function finishLine(): StreamChunk | undefined {
    let line = buffer + decode();
    if (firstLine && line.startsWith('\uFEFF')) line = line.slice(1);
    firstLine = false;
    buffer = '';
    recordBytes = 0;
    // NDJSON permits empty lines; a BOM only belongs at the start of the stream.
    if (/^[ \t\r]*$/.test(line)) return;
    if (completionDeadline !== undefined) throw new Error('Unexpected data after the final Ollama record');

    let record: unknown;
    try {
      record = JSON.parse(line);
    } catch {
      // Never pass fragments of a malformed upstream record as an error message.
      throw new Error('Invalid Ollama record');
    }
    if (!isRecord(record)) throw new Error('Invalid Ollama record');
    if (record.error != null) throw new Error('Ollama reported a generation error');

    const { done, message } = record;
    if ((done !== undefined && typeof done !== 'boolean')
      || (message !== undefined && !isRecord(message))
      || (done === undefined && message === undefined)) throw new Error('Invalid Ollama record');
    const content = (message as Record<string, unknown> | undefined)?.content;
    if (content !== undefined && typeof content !== 'string') throw new Error('Invalid Ollama record');

    if (done === true) {
      completionDeadline = performance.now() + completionGraceMs;
      finalUsage = completedTokenUsage(record.prompt_eval_count, record.eval_count);
    }
    if (typeof content === 'string' && content) {wroteText=true;return { type: 'text', text: content };}
  }

  async function readNext() {
    if (completionDeadline === undefined) return reader.read();
    // Check closure for trailing records, but don't hold the UI forever if
    // a provider/proxy leaves the response open. Blank chunks do not reset it.
    const remaining = completionDeadline - performance.now();
    const timeout = () => new Error('Ollama stream did not close after its final record');
    if (remaining <= 0) throw timeout();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(timeout()), remaining);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  try {
    while (true) {
      const { done, value } = await readNext();
      if (done) {
        const last = finishLine();
        if (completionDeadline === undefined) throw new Error('Ollama stream ended before its final record');
        if (last) yield last;
        // Only a clean EOF after the terminal record can publish usage.
        if (wroteText && finalUsage) yield {type:'usage',usage:finalUsage};
        return;
      }
      let start = 0;
      let newline = value.indexOf(0x0a, start);
      while (newline >= 0) {
        append(value.subarray(start, newline));
        const chunk = finishLine();
        if (chunk) yield chunk;
        start = newline + 1;
        newline = value.indexOf(0x0a, start);
      }
      if (start < value.length) append(value.subarray(start));
    }
  } finally {
    // Cancellation can itself hang or fail. It immediately releases pending
    // reads; don't replace an upstream error or hold the application for it.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
