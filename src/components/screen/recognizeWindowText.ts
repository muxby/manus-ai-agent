export class WindowOcrError extends Error {}

const OCR_TIMEOUT_MS = 20_000;

// Reads only the current, user-captured local canvas. Own the worker so closing
// the dialog can end the entire job, even during WASM initialization.
export async function recognizeWindowText(canvas: HTMLCanvasElement, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const image = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  signal.throwIfAborted();
  if (!image) throw new WindowOcrError('No snapshot is available to read.');

  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./windowOcrWorker.ts', import.meta.url), { type: 'module' });
    let finished = false;
    const finish = (callback: () => void) => {
      if (finished) return;
      finished = true;
      worker.onmessage = null;
      worker.onerror = null;
      window.clearTimeout(timeout);
      signal.removeEventListener('abort', cancelled);
      worker.terminate();
      callback();
    };
    const cancelled = () => finish(() => reject(new DOMException('Text extraction cancelled.', 'AbortError')));
    const timeout = window.setTimeout(
      () => finish(() => reject(new WindowOcrError('Local text extraction took too long. Try a clearly readable window.'))),
      OCR_TIMEOUT_MS,
    );

    signal.addEventListener('abort', cancelled, { once: true });
    worker.onmessage = ({ data }: MessageEvent<{ text?: unknown }>) => {
      const text = data?.text;
      if (typeof text === 'string') finish(() => resolve(text));
      else finish(() => reject(new WindowOcrError('Local text extraction could not run in this host.')));
    };
    worker.onerror = event => {
      event.preventDefault();
      finish(() => reject(new WindowOcrError('Local text extraction could not run in this host.')));
    };
    if (signal.aborted) return cancelled();
    try {
      worker.postMessage(image);
    } catch {
      finish(() => reject(new WindowOcrError('The current snapshot could not be read locally.')));
    }
  });
}
