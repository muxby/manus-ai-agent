import type { StreamChunk } from '../types';

// Ollama returns newline-delimited JSON; neither UTF-8 characters nor JSON
// records are guaranteed to align with fetch's Uint8Array boundaries.
export async function* readOllamaResponse(response: Response): AsyncGenerator<StreamChunk> {
  if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}`);
  if (!response.body) throw new Error('Ollama returned no response body');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let doneRecord = false;
  const consume = (line: string): StreamChunk | undefined => {
    if (!line.trim()) return;
    if (doneRecord) throw new Error('Unexpected data after the final Ollama record');
    const record = JSON.parse(line);
    if (record.error) throw new Error('Ollama reported a generation error');
    if (record.done === true) doneRecord = true;
    if (typeof record.message?.content === 'string' && record.message.content) {
      return { type: 'text', text: record.message.content };
    }
  };
  try {
    while (!doneRecord) {
      const { done, value } = await reader.read();
      if (done) {
        const last = consume(buffer + decoder.decode());
        if (last) yield last;
        if (!doneRecord) throw new Error('Ollama stream ended before its final record');
        return;
      }
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf('\n')) !== -1) {
        const chunk = consume(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
        if (chunk) yield chunk;
      }
      // Bound malformed records without limiting the size of the whole response.
      if (buffer.length > 1024 * 1024) throw new Error('Ollama record exceeded the size limit');
    }
  } finally {
    try { await reader.cancel(); } finally { reader.releaseLock(); }
  }
}
