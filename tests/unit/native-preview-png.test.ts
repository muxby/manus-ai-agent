import { describe, expect, it } from 'vitest';
import { nativePreviewPngSize } from '../../src/components/screen/nativePreviewPng';

const signature = [137, 80, 78, 71, 13, 10, 26, 10];
const u32 = (n: number) => [n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255];
function chunk(kind: string, data: number[]) {
  const payload = [...Array.from(kind, c => c.charCodeAt(0)), ...data];
  let crc = 0xffffffff;
  for (const byte of payload) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc & 1) ? ((crc >>> 1) ^ 0xedb88320) : (crc >>> 1);
  }
  return [...u32(data.length), ...payload, ...u32(crc ^ 0xffffffff)];
}
const header = (w = 100, h = 50, format = [8, 6, 0, 0, 0]) =>
  chunk('IHDR', [...u32(w), ...u32(h), ...format]);
// Dummy compressed bytes suffice here: the wire preflight is not a replacement decoder.
const idat = chunk('IDAT', [3]), end = chunk('IEND', []);
const buf = (...chunks: number[][]) => Uint8Array.from([...signature, ...chunks.flat()]).buffer;

describe('one-shot native preview PNG wire format', () => {
  it('accepts the bounded native envelope, including contiguous IDAT blocks', () => {
    expect(nativePreviewPngSize(buf(header(960, 640), idat, idat, end))).toEqual({width: 960, height: 640});
    expect(nativePreviewPngSize(buf(header(1, 1), idat, end))).toEqual({width: 1, height: 1});
  });
  it('rejects out-of-bounds headers and non-native color, depth, filter, compression or interlace', () => {
    for (const [w,h] of [[0,1],[1,0],[961,640],[960,641],[0xffffffff,1]]) {
      expect(nativePreviewPngSize(buf(header(w,h), idat, end))).toBeNull();
    }
    for (const format of [[16,6,0,0,0],[8,2,0,0,0],[8,6,1,0,0],[8,6,0,1,0],[8,6,0,0,1]]) {
      expect(nativePreviewPngSize(buf(header(1,1,format), idat, end))).toBeNull();
    }
  });
  it('requires one complete header and one terminal IEND, no metadata, APNG, or trailer', () => {
    for (const chunks of [
      [header(), end], [idat, end], [header(), idat], [header(), header(), idat, end],
      [header(), chunk('IDAT', []), end], [header(), idat, chunk('IEND', [1])],
      [header(), idat, end, end], [header(), idat, end, [0]],
      ...['acTL','fcTL','fdAT','tEXt','iCCP','PLTE','ABCD'].map(kind => [header(), idat, chunk(kind, [1]), idat, end]),
    ]) expect(nativePreviewPngSize(buf(...chunks))).toBeNull();
  });
  it('rejects bad CRC, altered signature, truncated or forged length and excessive chunk/byte counts', () => {
    const source = new Uint8Array(buf(header(), idat, end));
    for (const index of [0,7,8,15,29,32,45,source.length-1]) {
      const copy = source.slice(); copy[index] ^= 1;
      expect(nativePreviewPngSize(copy.buffer)).toBeNull();
    }
    for (let i = 0; i < source.length; i++) expect(nativePreviewPngSize(source.slice(0,i).buffer)).toBeNull();
    expect(nativePreviewPngSize(buf(header(), ...Array(4096).fill(idat), end))).toBeNull();
    expect(nativePreviewPngSize(new ArrayBuffer(3_000_001))).toBeNull();
  });
});
