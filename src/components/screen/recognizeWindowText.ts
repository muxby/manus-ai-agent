/// <reference types="vite/client" />

import workerAsset from 'tesseract.js/dist/worker.min.js?url';
import coreAsset from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import englishAsset from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url';
import { DEV_OCR_ASSET_PATHS, OCR_ASSET_DIGESTS, readExactOcrAsset, type LocalOcrAsset } from './localOcrAsset';
import { readWindowOcrText, type WindowOcrText } from './windowOcrText';
import { readWindowOcrDimensions, readWindowOcrRegionReply, type WindowOcrDimensions,
  type WindowOcrRegionRead } from './windowOcrRegions';

export class WindowOcrError extends Error {}

const OCR_TIMEOUT_MS = 20_000;

// Exact, locked Tesseract 7.0.0 / core 7.0.0 / English data 1.0.0
// distribution bytes. English accepts the exact gzip file or its exact
// decoded bytes because the local Vite server can supply Content-Encoding.
const OCR_ASSETS: readonly LocalOcrAsset[] = [
  { path: import.meta.env.DEV ? DEV_OCR_ASSET_PATHS.worker : workerAsset,
    mime: 'text/javascript', variants: OCR_ASSET_DIGESTS.worker },
  { path: import.meta.env.DEV ? DEV_OCR_ASSET_PATHS.core : coreAsset,
    mime: 'text/javascript', variants: OCR_ASSET_DIGESTS.core },
  { path: import.meta.env.DEV ? DEV_OCR_ASSET_PATHS.english : englishAsset,
    mime: 'application/octet-stream', variants: OCR_ASSET_DIGESTS.english },
];

// Reads only the current, user-captured local canvas. Own the worker and all
// object URLs, so closing the dialog stops loading and the entire OCR job.
type SnapshotEncoder = (canvas: HTMLCanvasElement, signal: AbortSignal) => Promise<Blob | null>;
export async function recognizeWindowText(canvas: HTMLCanvasElement, signal: AbortSignal, encode?: SnapshotEncoder): Promise<WindowOcrText> {
  return recognizeWindowReview(canvas, signal, undefined, encode);
}

export async function recognizeWindowTextWithRegions(
  canvas: HTMLCanvasElement, signal: AbortSignal,
): Promise<WindowOcrRegionRead> {
  signal.throwIfAborted();
  const dimensions = readWindowOcrDimensions({ width: canvas.width, height: canvas.height });
  if (!dimensions) throw new WindowOcrError('No snapshot is available to read.');
  return recognizeWindowReview(canvas, signal, dimensions);
}

function recognizeWindowReview(canvas: HTMLCanvasElement, signal: AbortSignal, dimensions: undefined, encode?: SnapshotEncoder): Promise<WindowOcrText>;
function recognizeWindowReview(canvas: HTMLCanvasElement, signal: AbortSignal, dimensions: WindowOcrDimensions): Promise<WindowOcrRegionRead>;
async function recognizeWindowReview(
  canvas: HTMLCanvasElement, signal: AbortSignal, dimensions: WindowOcrDimensions | undefined, encode?: SnapshotEncoder,
): Promise<WindowOcrText | WindowOcrRegionRead> {
  signal.throwIfAborted();
  const controller = new AbortController();
  const urls: string[] = [];
  let worker: Worker | undefined;
  const cancelled = () => controller.abort(new DOMException('Text extraction cancelled.', 'AbortError'));
  const timeout = window.setTimeout(() => controller.abort(
    new WindowOcrError('Local text extraction took too long. Try a clearly readable window.'),
  ), OCR_TIMEOUT_MS);
  signal.addEventListener('abort', cancelled, { once: true });
  const localSignal = controller.signal;
  let rejectAbort!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    rejectAbort = () => reject(localSignal.reason);
    localSignal.addEventListener('abort', rejectAbort, { once: true });
  });
  if (signal.aborted) cancelled();

  const sameDimensions = () => !dimensions || (canvas.width === dimensions.width && canvas.height === dimensions.height);
  const work = async () => {
    localSignal.throwIfAborted();
    const image = await (encode ? encode(canvas, localSignal) : new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png')));
    localSignal.throwIfAborted();
    if (!image || !image.size || image.size > 3_000_000 || !sameDimensions()) {
      throw new WindowOcrError('No snapshot is available to read.');
    }
    let blobs: Blob[];
    try {
      // Fetch known packaged dependencies in the document, where Tauri
      // handles its local scheme. A nested worker gets only Blob URLs, not
      // HTTP/custom-scheme asset paths, and never receives a remote asset URL.
      blobs = await Promise.all(OCR_ASSETS.map(asset =>
        readExactOcrAsset(asset, window.location.href, localSignal),
      ));
    } catch {
      localSignal.throwIfAborted();
      throw new WindowOcrError('Local OCR could not verify its bundled assets.');
    }
    localSignal.throwIfAborted();
    const [workerPath, corePath, langPath] = blobs.map(blob => {
      const url = URL.createObjectURL(blob);
      urls.push(url);
      return url;
    });

    try {
      worker = new Worker(new URL('./windowOcrWorker.ts', import.meta.url), { type: 'module' });
    } catch {
      throw new WindowOcrError('Local OCR isolated worker could not start.');
    }
    const activeWorker = worker;
    return new Promise<WindowOcrText | WindowOcrRegionRead>((resolve, reject) => {
      activeWorker.onmessage = ({ data }: MessageEvent<unknown>) => {
        const result = dimensions ? readWindowOcrRegionReply(data, dimensions) : readWindowOcrText(data);
        if (result && sameDimensions()) { resolve(result); return; }
        // Fixed diagnostic values only; no raw response data is displayed.
        const error = data && typeof data === 'object' ? Object.getOwnPropertyDescriptor(data, 'error')?.value : undefined;
        if (error === 'engine-init') reject(new WindowOcrError('Local OCR could not initialize its packaged engine.'));
        else if (error === 'recognition') reject(new WindowOcrError('Local OCR could not recognize text in this host.'));
        else reject(new WindowOcrError('Local text extraction could not run in this host.'));
      };
      activeWorker.onerror = event => {
        event.preventDefault();
        reject(new WindowOcrError('Local OCR isolated worker could not start.'));
      };
      try {
        localSignal.throwIfAborted();
        // The pinned Tesseract API recognizes a core path ending in "js" and
        // appends /eng.traineddata.gz to langPath. URL fragments meet both
        // conventions without changing the Blob resource being loaded.
        if (!sameDimensions()) throw new WindowOcrError('No snapshot is available to read.');
        activeWorker.postMessage({
          image, workerPath,
          corePath: corePath + '#manus-ocr-core.js',
          langPath: langPath + '#manus-ocr-english',
          ...(dimensions ? { regionDimensions: dimensions } : {}),
        });
      } catch {
        reject(new WindowOcrError('The current snapshot could not be read locally.'));
      }
    });
  };
  try {
    return await Promise.race([work(), aborted]);
  } finally {
    // Includes cancellation during asset loading, initialization, recognition
    // and timeout. No model upload, persistent object URL or worker survives.
    signal.removeEventListener('abort', cancelled);
    localSignal.removeEventListener('abort', rejectAbort);
    controller.abort();
    window.clearTimeout(timeout);
    try {
      if (worker) {
        worker.onmessage = null;
        worker.onerror = null;
        worker.terminate();
      }
    } finally {
      for (const url of urls) URL.revokeObjectURL(url);
    }
  }
}
