import { boundedReferencePixels, MAX_REFERENCE_PNG_BYTES } from './referencePngBounds';

// HTMLCanvasElement.toBlob can wait for an idle frame for several seconds.
// On modern browsers, move only the already scaled, user-selected bitmap
// into a one-shot same-origin worker. It has no capture or network access code.
export async function encodeReferencePng(canvas: HTMLCanvasElement, signal: AbortSignal): Promise<Blob | null> {
  signal.throwIfAborted();
  const { width, height } = canvas;
  if (!boundedReferencePixels(width, height)) throw Error('Invalid reference dimensions.');
  if (typeof OffscreenCanvas === 'undefined' || typeof OffscreenCanvas.prototype.convertToBlob !== 'function' ||
      typeof Worker === 'undefined') {
    return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('Reference pixels unavailable.');
  const { data } = ctx.getImageData(0, 0, width, height);
  signal.throwIfAborted();
  const worker = new Worker(new URL('./referencePngEncoder.worker.ts', import.meta.url), { type: 'module' });
  let abort: () => void = () => {};
  try {
    return await new Promise<Blob>((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      signal.throwIfAborted();
      worker.onmessage = ({data}) => {
        if (data instanceof Blob && data.type === 'image/png' && data.size > 0 && data.size <= MAX_REFERENCE_PNG_BYTES) resolve(data);
        else reject(Error('Invalid reference PNG.'));
      };
      worker.onerror = event => { event.preventDefault(); reject(Error('Reference PNG encoding failed.')); };
      worker.onmessageerror = () => reject(Error('Invalid reference PNG response.'));
      worker.postMessage({ width, height, rgba: data.buffer }, [data.buffer]);
    });
  } finally {
    signal.removeEventListener('abort', abort);
    worker.terminate();
  }
}
