import { readFile, readdir, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Plugin } from 'vite';
import { PDF_WORKER_DIR, PDF_WORKER_NAME, PDF_WORKER_VERSION } from './src/components/MessageFeed/localPdfWorkerAsset';

// Resolve *from react-pdf*, not an incidental top-level hoist. Source bytes
// and any adjacent third-party notices are copied without transformation.
async function lockedPdfFiles(root: string) {
  const importer = await realpath(path.join(root, 'node_modules/react-pdf/package.json'));
  const worker = createRequire(importer).resolve('pdfjs-dist/build/pdf.worker.min.mjs');
  const build = path.dirname(worker);
  const pkg = path.dirname(build);
  const metadata = JSON.parse(await readFile(path.join(pkg, 'package.json'), 'utf8'));
  if (metadata.name !== 'pdfjs-dist' || metadata.version !== PDF_WORKER_VERSION) {
    throw new Error('The PDF renderer and the packaged worker must use the pinned version.');
  }
  const files = new Map<string, Buffer>();
  files.set(PDF_WORKER_NAME, await readFile(worker));
  for (const [dir, names] of [
    [pkg, /^(?:licen[cs]e|notice|copying|copyright)(?:[._-][a-z0-9._-]+)?$/i],
    [build, /^pdf\.worker\.min\.mjs\.(?:licen[cs]es?|notice|copyright)(?:[._-][a-z0-9._-]+)?$/i],
  ] as const) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isFile() && names.test(entry.name)) {
        files.set(entry.name, await readFile(path.join(dir, entry.name)));
      }
    }
  }
  if (!files.has('LICENSE')) throw new Error('The packaged PDF worker license is missing.');
  const header = files.get(PDF_WORKER_NAME)!.subarray(0, 8192).toString('utf8');
  for (const match of header.matchAll(/For license information please see ([^\s*]+)/gi)) {
    if (!files.has(match[1])) throw new Error('A notice referenced by the PDF worker is missing.');
  }
  return files;
}

export function localPdfWorker(root: string): Plugin {
  let files: ReturnType<typeof lockedPdfFiles> | undefined;
  const load = () => files ??= lockedPdfFiles(root);
  const prefix = '/' + PDF_WORKER_DIR + '/';
  return {
    name: 'manus-locked-local-pdf-worker',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = request.url ?? '';
        if (!url.startsWith(prefix)) return next();
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          response.statusCode = 405;
          response.setHeader('Allow', 'GET, HEAD');
          response.end();
          return;
        }
        // The URL only selects an entry from a fixed dependency-file map.
        // It is never joined to a filesystem path or forwarded elsewhere.
        void load().then(assets => {
          const name = url.slice(prefix.length);
          const bytes = assets.get(name);
          if (!bytes) { response.statusCode = 404; response.end(); return; }
          response.setHeader('Content-Type', name === PDF_WORKER_NAME ? 'text/javascript' : 'text/plain; charset=utf-8');
          response.setHeader('Content-Length', bytes.length);
          response.setHeader('X-Content-Type-Options', 'nosniff');
          response.end(request.method === 'HEAD' ? undefined : bytes);
        }, () => { response.statusCode = 503; response.end('The locked local PDF asset is unavailable.'); });
      });
    },
    async generateBundle() {
      for (const [name, source] of await load()) {
        this.emitFile({ type: 'asset', fileName: PDF_WORKER_DIR + '/' + name, source });
      }
    },
  };
}
