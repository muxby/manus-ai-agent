// Matched to the exact pdfjs-dist used by the locked react-pdf renderer.
// A missing asset must fail locally, never fall back to a CDN.
export const PDF_WORKER_VERSION = '5.4.296';
export const PDF_WORKER_DIR = 'vendor/pdfjs-' + PDF_WORKER_VERSION;
export const PDF_WORKER_NAME = 'pdf.worker.min.mjs';
export const PDF_WORKER_URL = '/' + PDF_WORKER_DIR + '/' + PDF_WORKER_NAME;
