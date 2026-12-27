import { expect, test } from 'vitest';
import { build } from 'vite';
import { readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { localPdfWorker } from '../../vite.pdf-worker';
import { PDF_WORKER_DIR, PDF_WORKER_NAME, PDF_WORKER_VERSION } from '../../src/components/MessageFeed/localPdfWorkerAsset';

test('asset build emits the locked renderer worker and its actual upstream license unchanged', async () => {
  const root = process.cwd();
  const resolve = createRequire(await realpath(path.join(root, 'node_modules/react-pdf/package.json'))).resolve;
  const worker = resolve('pdfjs-dist/build/pdf.worker.min.mjs');
  const lock = JSON.parse(await readFile(path.join(root, 'package-lock.json'), 'utf8'));
  expect(lock.packages['node_modules/react-pdf'].dependencies['pdfjs-dist']).toBe(PDF_WORKER_VERSION);
  const built = await build({ configFile: false, root, publicDir: false, logLevel: 'silent',
    plugins: [localPdfWorker(root), { name: 'synthetic-entry',
      resolveId(id) { if (id === 'local-pdf-probe') return '\0local-pdf-probe'; },
      load(id) { if (id === '\0local-pdf-probe') return 'export default 1;'; },
    }],
    build: { write: false, minify: false, rollupOptions: { input: 'local-pdf-probe' } },
  });
  if (Array.isArray(built) || !('output' in built)) throw Error('Unexpected asset build output');
  const get = (name: string) => {
    const entry = built.output.find(item => item.fileName === PDF_WORKER_DIR + '/' + name);
    if (entry?.type !== 'asset') throw Error('Missing packaged PDF asset: ' + name);
    return Buffer.from(entry.source as Uint8Array);
  };
  expect(get(PDF_WORKER_NAME).equals(await readFile(worker))).toBe(true);
  const license = await readFile(path.resolve(path.dirname(worker), '../LICENSE'));
  expect(license.toString('utf8')).toContain('Apache License');
  expect(get('LICENSE').equals(license)).toBe(true);
}, 20_000);
