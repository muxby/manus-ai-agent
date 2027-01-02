import { boundedReferencePixels, MAX_REFERENCE_PNG_BYTES } from './referencePngBounds';

self.addEventListener('message', async ({ data }: MessageEvent) => {
  try {
    const { width, height, rgba } = data;
    if (!boundedReferencePixels(width, height) || !(rgba instanceof ArrayBuffer) ||
        rgba.byteLength !== width * height * 4) throw Error();
    const frame = new OffscreenCanvas(width, height);
    const ctx = frame.getContext('2d');
    if (!ctx) throw Error();
    ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
    const image = await frame.convertToBlob({ type: 'image/png' });
    if (image.type !== 'image/png' || !image.size || image.size > MAX_REFERENCE_PNG_BYTES) throw Error();
    self.postMessage(image);
  } catch {
    self.postMessage(null);
  }
}, { once: true });
