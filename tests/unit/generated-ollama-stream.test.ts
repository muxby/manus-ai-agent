import { expect, it } from 'vitest';
import { readOllamaResponse } from '../../src/agent-core/os/ollamaStream';

const encoder = new TextEncoder();
const variants = [
  'آب', '🐉', 'café', '海岸', 'हिन्दी', '👩🏽‍💻', 'é e\u0301', 'ภาษาไทย',
  '🪶 "quotes" / backslash \\', '⚡ tab\tnewline\nline', 'בוקר', '가 한글',
];
const layouts = [
  { separator: '\n', prefix: '', suffix: '\n', gap: '' },
  { separator: '\r\n', prefix: '\uFEFF', suffix: '', gap: '\r\n' },
  { separator: '\n', prefix: '\n\n', suffix: '', gap: '\n' },
  { separator: '\r\n', prefix: '\r\n', suffix: '\r\n\r\n', gap: ' \t\r\n' },
];
const kinds = ['complete', 'truncated', 'post-done', 'damaged-utf8'] as const;

function chunkedResponse(bytes: Uint8Array, a: number, b: number, c: number) {
  let index = 0;
  const parts = [bytes.subarray(0, a), bytes.subarray(a, b), bytes.subarray(b, c), bytes.subarray(c)];
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < parts.length) controller.enqueue(parts[index++]);
      else controller.close();
    },
  }));
}

it.runIf(process.env.MANUS_STREAM_CAMPAIGN === '1')(
  'matches the expected result for all 131,072 distinct NDJSON payload, layout, and chunk partitions',
  { timeout: 180_000 },
  async () => {
    let checked = 0;
    const stats = { complete: 0, truncated: 0, 'post-done': 0, 'damaged-utf8': 0 };
    for (let payload = 0; payload < 128; payload++) {
      const first = `fragment ${payload.toString(16).padStart(2, '0')}: ${variants[payload % variants.length]}\r\n`;
      const last = `公園 ${payload.toString(16).padStart(2, '0')} 🛰️`;
      const firstRecord = JSON.stringify({ message: { content: first }, done: false });
      // A reasoning-only record is legal and must not leak into content.
      const thinking = JSON.stringify({ message: { thinking: 'not visible' }, done: false });
      const lastRecord = JSON.stringify({ message: { content: last }, done: true });
      for (const [layoutIndex, { separator, prefix, suffix, gap }] of layouts.entries()) {
        const body = prefix + firstRecord + separator + gap + thinking + separator;
        for (const kind of kinds) {
          const wire = kind === 'truncated'
            ? body + suffix
            : body + lastRecord + (kind === 'post-done'
              ? separator + '{"message":{"content":"trailing"},"done":false}' + suffix
              : suffix);
          const bytes = encoder.encode(wire);
          const firstUnicodeOffset = encoder.encode(prefix + firstRecord.slice(0, firstRecord.search(/[^\x00-\x7F]/))).length;
          if (kind === 'damaged-utf8') bytes[firstUnicodeOffset + 1] = 0xff;
          const trailingCut = encoder.encode(body).length - 1;

          // Cuts 1..16 are unique, independently combined with four offsets
          // around a non-ASCII code point. The third cut straddles the final
          // record boundary. Every case has distinct input bytes or partition.
          for (let early = 1; early <= 16; early++) {
            for (let unicode = 0; unicode < 4; unicode++) {
              const middle = firstUnicodeOffset + unicode;
              let answer = '';
              let failure: Error | undefined;
              try {
                for await (const chunk of readOllamaResponse(chunkedResponse(bytes, early, middle, trailingCut))) {
                  answer += chunk.text;
                }
              } catch (error) {
                failure = error as Error;
              }
              const expected = kind === 'complete' ? first + last : undefined;
              const issue = expected === undefined ? !failure : !!failure || answer !== expected;
              if (issue) {
                throw new Error(`Case ${payload}/${layoutIndex}/${kind}/${early}/${unicode}: ${failure?.message ?? 'unexpected output or no rejection'}`);
              }
              checked++;
              stats[kind]++;
            }
          }
        }
      }
    }
    expect(stats).toEqual({ complete: 32768, truncated: 32768, 'post-done': 32768, 'damaged-utf8': 32768 });
    expect(checked).toBe(131072);
  },
);
