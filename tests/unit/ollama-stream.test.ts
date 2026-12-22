import { describe, expect, it } from 'vitest';
import { readOllamaResponse } from '../../src/agent-core/os/ollamaStream';
function response(s: string) {
  const bytes = new TextEncoder().encode(s);
  return new Response(new ReadableStream({start(c) {
    // Split every code point, JSON record and delimiter across chunks.
    for (const byte of bytes) c.enqueue(Uint8Array.of(byte));
    c.close();
  }}));
}
async function collect(r: Response) {
  const texts = [];
  for await (const chunk of readOllamaResponse(r)) texts.push(chunk.text);
  return texts.join('');
}
describe('local Ollama stream', () => {
  it('decodes UTF-8, CRLF and final record without a trailing newline', async () => {
    expect(await collect(response('{"message":{"content":"چ"}}\r\n{"message":{"content":"!"},"done":true}'))).toBe('چ!');
  });
  it('rejects an HTTP error without reading its response body into the UI', async () => {
    await expect(collect(new Response('private error', {status: 503}))).rejects.toThrow('HTTP 503');
  });
  it('rejects malformed, error, and truncated streams', async () => {
    for (const s of ['not json\n','{"error":"missing model"}\n','{"message":{"content":"part"}}\n']) {
      await expect(collect(response(s))).rejects.toThrow();
    }
  });
});
