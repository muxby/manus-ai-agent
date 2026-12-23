/// <reference types="vite/client" />

import Tesseract from 'tesseract.js/dist/tesseract.esm.min.js';
import type { Worker as OcrWorker } from 'tesseract.js';
import workerAsset from 'tesseract.js/dist/worker.min.js?url';
import coreAsset from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import englishAsset from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url';

const scope = self as unknown as {
  postMessage(value: { text?: string }): void;
  addEventListener(event: 'message', handler: (message: MessageEvent<unknown>) => void, options: { once: boolean }): void;
};

function packagedUrl(path: string) {
  const uri = new URL(path, self.location.href);
  if (uri.protocol !== self.location.protocol || uri.host !== self.location.host
    || uri.origin !== self.location.origin || !['https:', 'http:', 'tauri:'].includes(uri.protocol)) {
    throw new Error('Expected a packaged local OCR asset.');
  }
  return uri.href;
}

scope.addEventListener('message', async ({ data: image }) => {
  if (!(image instanceof Blob) || image.type !== 'image/png' || !image.size || image.size > 3_000_000) {
    scope.postMessage({});
    return;
  }
  let engine: OcrWorker | undefined;
  try {
    let rejectFault!: (reason: Error) => void;
    const fault = new Promise<never>((_, reject) => { rejectFault = reject; });
    // Tesseract appends /eng.traineddata.gz to langPath. Append that
    // suffix to a URL fragment, not the HTTP path, so it loads the exact
    // bundled asset even when Vite has added a fingerprint to its filename.
    // An explicit langPath disables Tesseract's vendor CDN default.
    const languageUrl = new URL(packagedUrl(englishAsset));
    languageUrl.hash = 'local-english';
    engine = await Promise.race([fault, Tesseract.createWorker('eng', Tesseract.OEM.LSTM_ONLY, {
      langPath: languageUrl.href,
      workerPath: packagedUrl(workerAsset),
      corePath: packagedUrl(coreAsset),
      workerBlobURL: false,
      cacheMethod: 'none',
      errorHandler: () => rejectFault(new Error('OCR engine error.')),
    })]);
    const result = await Promise.race([fault, engine.recognize(image)]);
    scope.postMessage({ text: result.data.text.trim().slice(0, 6000) });
  } catch {
    scope.postMessage({});
  } finally {
    await engine?.terminate();
  }
}, { once: true });
