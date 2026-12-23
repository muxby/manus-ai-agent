import { describe, expect, it, vi } from 'vitest';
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

const encoder = new TextEncoder();
const encode = (text: string) => encoder.encode(text);
const record = (content: string) => JSON.stringify({ message: { content }, done: false });
const final = '{"done":true}';
async function streamError(response: Response): Promise<string | undefined> {
  try {
    await collect(response);
  } catch (error) {
    return (error as Error).message;
  }
}
function chunks(...parts: (string | Uint8Array)[]) {
  let index = 0;
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index === parts.length) controller.close();
      else {
        const part = parts[index++];
        controller.enqueue(typeof part === 'string' ? encode(part) : part);
      }
    },
  }));
}

describe('Ollama records are parsed independent of wire framing', () => {
  it('rejects data after completion even in a later chunk or without a newline', async () => {
    for (const r of [
      chunks(final + '\n' + record('late') + '\n'),
      chunks(final + '\n', record('late') + '\n'),
      chunks(final + '\n', record('late')),
    ]) {
      await expect(collect(r)).rejects.toThrow('Unexpected data after the final Ollama record');
    }
    expect(await collect(chunks(record('ok') + '\n', final + '\n', '\r\n \t'))).toBe('ok');
  });

  it('bounds the post-completion wait, even if the body only sends blanks and cancellation hangs', async () => {
    vi.useFakeTimers();
    try {
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      const cancel = vi.fn(() => new Promise<void>(() => {}));
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          controller = c;
          c.enqueue(encode(final + '\n'));
        },
        cancel,
      });
      const result = collect(new Response(body));
      const checked = expect(result).rejects.toThrow('Ollama stream did not close after its final record');
      await vi.advanceTimersByTimeAsync(1_200);
      controller.enqueue(encode(' \r\n'));
      await vi.advanceTimersByTimeAsync(799);
      expect(cancel).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await checked;
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(body.locked).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not accept corrupted UTF-8 as model text', async () => {
    await expect(collect(chunks(
      '{"message":{"content":"',
      Uint8Array.of(0xf0, 0x9f),
      Uint8Array.of(0xff),
      '"}}\n' + final,
    ))).rejects.toThrow('Invalid UTF-8');
  });

  it('checks the record size in bytes even when the newline is already available', async () => {
    const large = record('🐉'.repeat(300_000));
    expect(large.length).toBeLessThan(1024 * 1024);
    expect(await streamError(chunks(large + '\n' + final))).toContain('size limit');
    expect(await streamError(chunks(large.slice(0, 400_000), large.slice(400_000) + '\n', final))).toContain('size limit');
  });

  it('allows an exact-size payload and rejects the next byte', async () => {
    const limit = 1024 * 1024;
    const content = 'a'.repeat(limit - record('').length);
    expect((await collect(chunks(record(content) + '\n', final))).length).toBe(content.length);
    expect(await streamError(chunks(record(content + 'a') + '\n', final))).toContain('size limit');
  });

  it.each(['null', '42', '[]', '{}', '{"done":"false"}', '{"message":[]}', '{"message":{"content":12}}'])(
    'rejects invalid protocol data before later completion (%s)',
    async (badRecord) => {
      await expect(collect(chunks(badRecord + '\n', final))).rejects.toThrow('Invalid Ollama record');
    },
  );

  it('keeps the original parse error if body cleanup itself fails', async () => {
    let sent = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sent) {
          sent = true;
          controller.enqueue(encode('not JSON\n'));
        }
      },
      cancel() { throw new Error('cleanup failed'); },
    });
    await expect(collect(new Response(body))).rejects.toThrow('Invalid Ollama record');
    expect(body.locked).toBe(false);
  });

  it('does not expose JSON parser details from an invalid record', async () => {
    await expect(collect(chunks('{"unparsed":broken}\n', final))).rejects.toThrow(/^Invalid Ollama record$/);
  });
});
