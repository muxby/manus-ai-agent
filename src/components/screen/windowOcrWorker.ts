import Tesseract from 'tesseract.js/dist/tesseract.esm.min.js';
import type { Worker as OcrWorker } from 'tesseract.js';
import { boundWindowOcrText, type WindowOcrText } from './windowOcrText';

type OcrFailure = 'invalid-input' | 'engine-init' | 'recognition';
const scope = self as unknown as {
  postMessage(value: WindowOcrText | { error: OcrFailure }): void;
  addEventListener(event: 'message', handler: (message: MessageEvent<unknown>) => void, options: { once: boolean }): void;
};

// Restrict all engine dependency URLs to same-origin Blob objects from the
// owning document. No Tauri scheme request, HTTP fetch or CDN fallback from
// this worker or its child. The locked assets were verified in the document.
function localBlobPath(value: unknown, hash: string): string {
  if (typeof value !== 'string' || value.length > 512) throw new Error('Invalid OCR asset reference.');
  const uri = new URL(value);
  if (uri.protocol !== 'blob:' || uri.origin !== self.location.origin || uri.hash !== hash) {
    throw new Error('Expected a local OCR object URL.');
  }
  return uri.href;
}

scope.addEventListener('message', async ({ data }) => {
  if (!data || typeof data !== 'object') {
    scope.postMessage({ error: 'invalid-input' });
    return;
  }
  const { image, workerPath: worker, corePath: core, langPath: lang } = data as Record<string, unknown>;
  if (!(image instanceof Blob) || image.type !== 'image/png' || !image.size || image.size > 3_000_000) {
    scope.postMessage({ error: 'invalid-input' });
    return;
  }
  let workerPath: string, corePath: string, langPath: string;
  try {
    workerPath = localBlobPath(worker, '');
    corePath = localBlobPath(core, '#manus-ocr-core.js');
    langPath = localBlobPath(lang, '#manus-ocr-english');
  } catch {
    scope.postMessage({ error: 'invalid-input' });
    return;
  }

  let engine: OcrWorker | undefined;
  let phase: OcrFailure = 'engine-init';
  try {
    let rejectFault!: (reason: Error) => void;
    const fault = new Promise<never>((_, reject) => { rejectFault = reject; });
    engine = await Promise.race([fault, Tesseract.createWorker('eng', Tesseract.OEM.LSTM_ONLY, {
      langPath,
      workerPath,
      corePath,
      workerBlobURL: false,
      cacheMethod: 'none',
      errorHandler: () => rejectFault(new Error('OCR engine error.')),
    })]);
    phase = 'recognition';
    const result = await Promise.race([fault, engine.recognize(image)]);
    scope.postMessage(boundWindowOcrText(result.data.text));
  } catch {
    // Only a fixed stage is returned. No raw error, URL, frame or OCR bytes.
    scope.postMessage({ error: phase });
  } finally {
    await engine?.terminate();
  }
}, { once: true });
