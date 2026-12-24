// Private, document-origin loading of pinned OCR assets. Worker contexts in
// packaged WebView2 cannot reliably request Tauri's custom-protocol files.
export type LocalOcrAsset = {
  path: string;
  mime: string;
  variants: readonly { size: number; sha256: string }[];
};

// The package-lock pins the three distributions. Keep these exact byte
// identities next to the loader and verify them in the unit suite.
// Vite's dev transform middleware treats a .js URL as a module even
// when the caller wanted exact file bytes. The dev server exposes these
// three literal dependency-only routes before that transform pipeline.
export const DEV_OCR_ASSET_PATHS = {
  worker: '/__manus-local-ocr/worker.min.js',
  core: '/__manus-local-ocr/tesseract-core-lstm.wasm.js',
  english: '/__manus-local-ocr/eng.traineddata.gz',
} as const;

export const OCR_ASSET_DIGESTS = {
  worker: [
    { size: 111307, sha256: '576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d' },
  ],
  core: [
    { size: 3896484, sha256: 'eef5f8b2f8e20e150680b20adaec4a60babafee3adbe8a94583c81fee46e8680' },
  ],
  english: [
    { size: 2952873, sha256: '45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91' },
    { size: 5199098, sha256: '5dc5d8d640a212c9d6184921ba103b186f50e0fed9ee716c53e6b312b400d747' },
  ],
} as const;

export function packagedOcrUrl(path: string, page: string): URL {
  const base = new URL(page);
  const uri = new URL(path, base);
  if (!['https:', 'http:', 'tauri:'].includes(base.protocol) ||
      uri.protocol !== base.protocol || uri.host !== base.host || uri.origin !== base.origin ||
      uri.username || uri.password || uri.hash) {
    throw new Error('Expected a packaged local OCR asset.');
  }
  return uri;
}

export async function readExactOcrAsset(asset: LocalOcrAsset, page: string, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted();
  const uri = packagedOcrUrl(asset.path, page);
  const maximum = Math.max(...asset.variants.map(variant => variant.size));
  // This is a static resource GET, never the snapshot. Do not follow redirects
  // or send credentials even if a local development host is misconfigured.
  const response = await fetch(uri.href, {
    method: 'GET', cache: 'no-store', credentials: 'omit', redirect: 'error', signal,
  });
  if (!response.ok || response.redirected ||
      (response.url && new URL(response.url).href !== uri.href) || !response.body) {
    throw new Error('The packaged OCR asset is unavailable.');
  }
  const buffer = new Uint8Array(maximum);
  let offset = 0;
  let completed = false;
  const reader = response.body.getReader();
  try {
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength > maximum - offset) {
        throw new Error('The packaged OCR asset has an invalid size.');
      }
      buffer.set(value, offset);
      offset += value.byteLength;
    }
    completed = true;
  } finally {
    if (!completed) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  signal.throwIfAborted();
  const variants = asset.variants.filter(variant => variant.size === offset);
  if (!variants.length) throw new Error('The packaged OCR asset has an invalid size.');
  const bytes = buffer.subarray(0, offset);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hash = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  signal.throwIfAborted();
  if (!variants.some(variant => variant.sha256 === hash)) {
    throw new Error('The packaged OCR asset could not be verified.');
  }
  return new Blob([bytes], { type: asset.mime });
}
