import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OCR_ASSET_DIGESTS, packagedOcrUrl, readExactOcrAsset } from '../../src/components/screen/localOcrAsset';

const page = 'http://tauri.localhost/index.html';
const signal = () => new AbortController().signal;
const data = new TextEncoder().encode('verified asset');
const identity = (bytes: Uint8Array) => ({
  size: bytes.byteLength,
  sha256: createHash('sha256').update(bytes).digest('hex'),
});
const asset = { path: '/assets/engine.js', mime: 'text/javascript', variants: [identity(data)] };
afterEach(() => vi.unstubAllGlobals());

describe('local OCR dependency assets', () => {
  it('matches the installed locked engine and compressed/decoded training data exactly', () => {
    const pinned = (path: string) => readFileSync(resolve('node_modules', path));
    expect(identity(pinned('tesseract.js/dist/worker.min.js'))).toEqual(OCR_ASSET_DIGESTS.worker[0]);
    expect(identity(pinned('tesseract.js-core/tesseract-core-lstm.wasm.js'))).toEqual(OCR_ASSET_DIGESTS.core[0]);
    const english = pinned('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz');
    expect(identity(english)).toEqual(OCR_ASSET_DIGESTS.english[0]);
    expect(identity(gunzipSync(english))).toEqual(OCR_ASSET_DIGESTS.english[1]);
  });

  it('accepts fixed same-origin HTTP and tauri asset paths, rejects remote or ambiguous URLs', () => {
    expect(packagedOcrUrl('/assets/test.js', page).href).toBe('http://tauri.localhost/assets/test.js');
    expect(packagedOcrUrl('/assets/test.js', 'tauri://localhost/index.html').href).toBe('tauri://localhost/assets/test.js');
    for (const path of [
      'https://example.invalid/test.js', '//example.invalid/x', 'http://other.localhost/x',
      'https://tauri.localhost/x', 'http://user:pass@tauri.localhost/x', '/assets/x#y',
      'blob:http://tauri.localhost/x', 'data:text/javascript,example',
    ]) expect(() => packagedOcrUrl(path, page)).toThrow();
  });

  it('fetches only the exact verified packaged asset with no credentials or redirects', async () => {
    const fetch = vi.fn(async () => new Response(data));
    vi.stubGlobal('fetch', fetch);
    const abort = signal();
    const blob = await readExactOcrAsset(asset, page, abort);
    expect(await blob.text()).toBe('verified asset');
    expect(blob.type).toBe(asset.mime);
    expect(fetch).toHaveBeenCalledExactlyOnceWith('http://tauri.localhost/assets/engine.js', {
      method: 'GET', cache: 'no-store', credentials: 'omit', redirect: 'error', signal: abort,
    });
  });

  it('accepts a second exact encoding variant, rejects corrupted bytes of the same length', async () => {
    const alternate = new TextEncoder().encode('decoded alternate');
    const fetch = vi.fn(async () => new Response(alternate));
    vi.stubGlobal('fetch', fetch);
    const variants = [...asset.variants, identity(alternate)];
    expect(await (await readExactOcrAsset({ ...asset, variants }, page, signal())).text()).toBe('decoded alternate');
    fetch.mockResolvedValueOnce(new Response(new Uint8Array(data.length)));
    await expect(readExactOcrAsset(asset, page, signal())).rejects.toThrow('could not be verified');
  });

  it('cancels an oversized stream before allocating an unbounded body', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(data.length + 1)); },
      cancel,
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body)));
    await expect(readExactOcrAsset(asset, page, signal())).rejects.toThrow('invalid size');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('rejects incomplete, failed or redirected asset responses', async () => {
    const fetch = vi.fn(async () => new Response(data.subarray(0, 1)));
    vi.stubGlobal('fetch', fetch);
    await expect(readExactOcrAsset(asset, page, signal())).rejects.toThrow('invalid size');
    fetch.mockResolvedValueOnce(new Response(data, { status: 404 }));
    await expect(readExactOcrAsset(asset, page, signal())).rejects.toThrow('unavailable');
    const redirected = new Response(data);
    Object.defineProperty(redirected, 'redirected', { value: true });
    fetch.mockResolvedValueOnce(redirected);
    await expect(readExactOcrAsset(asset, page, signal())).rejects.toThrow('unavailable');
    const wrongUrl = new Response(data);
    Object.defineProperty(wrongUrl, 'url', { value: 'http://other.localhost/x' });
    fetch.mockResolvedValueOnce(wrongUrl);
    await expect(readExactOcrAsset(asset, page, signal())).rejects.toThrow('unavailable');
  });

  it('refuses an aborted request before any fetch', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const abort = new AbortController();
    abort.abort();
    await expect(readExactOcrAsset(asset, page, abort.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).not.toHaveBeenCalled();
  });
});
