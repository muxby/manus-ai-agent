// Narrow wire format shared with the native one-shot RGBA8 encoder, not a general PNG reader.
const signature = [137, 80, 78, 71, 13, 10, 26, 10];
const maxBytes = 3_000_000;
const maxChunks = 4096;
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let crc = n;
  for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  return crc >>> 0;
});

export function nativePreviewPngSize(buffer: ArrayBuffer): { width: number; height: number } | null {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 58 || buffer.byteLength > maxBytes) return null;
  const b = new Uint8Array(buffer);
  if (!signature.every((v, i) => b[i] === v)) return null;
  const view = new DataView(buffer);
  let offset = 8, width = 0, height = 0, dataBytes = 0;
  for (let count = 0; count < maxChunks && b.length - offset >= 12; count++) {
    const length = view.getUint32(offset);
    if (length > b.length - offset - 12) return null;
    const kind = view.getUint32(offset + 4);
    const data = offset + 8, end = data + length, next = end + 4;
    if (count === 0) {
      if (kind !== 0x49484452 || length !== 13) return null; // IHDR
      width = view.getUint32(data);
      height = view.getUint32(data + 4);
      if (!width || width > 960 || !height || height > 640 ||
          b[data + 8] !== 8 || b[data + 9] !== 6 ||
          b[data + 10] !== 0 || b[data + 11] !== 0 || b[data + 12] !== 0) return null;
    } else if (kind === 0x49444154) { // IDAT
      dataBytes += length;
    } else if (kind !== 0x49454e44 || length !== 0 || dataBytes === 0 || next !== b.length) {
      return null; // no extra metadata, animation, trailing bytes, or second image
    }
    let crc = 0xffffffff;
    for (let i = offset + 4; i < end; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ b[i]) & 255];
    if (((crc ^ 0xffffffff) >>> 0) !== view.getUint32(end)) return null;
    if (kind === 0x49454e44) return { width, height }; // IEND
    offset = next;
  }
  return null;
}
