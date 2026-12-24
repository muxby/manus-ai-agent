import { transcriptText, transcriptFilename } from './sessionTranscriptExport';
import type { ExportFormat, TranscriptExport } from './sessionTranscriptExport';

export interface PaperOptions { size: 'a4' | 'letter'; orientation: 'portrait' | 'landscape' }
export interface DownloadOptions { signal?: AbortSignal; onPage?: (pages: number) => void }
export const MAX_EXPORT_BYTES = 2 * 1024 * 1024;
export const MAX_PDF_TEXT_BYTES = 128 * 1024;
export const MAX_PDF_PAGES = 32;
export const MAX_EXPORT_PREVIEW_CHARS = 32 * 1024;
export const DOWNLOAD_REQUESTED = 'Download requested. Check your downloads or save dialog; Manus cannot confirm the file was saved.';

class ExportLimitError extends Error {}
function sizeError(format: ExportFormat) {
  return new ExportLimitError(format === 'pdf'
    ? 'PDF text exceeds 128 KiB. Choose a text format instead; no PDF was downloaded.'
    : 'The selected format would exceed the 2 MiB download limit. No file was downloaded.');
}
const pageError = () => new ExportLimitError('The PDF would exceed 32 pages. Choose a text format instead; no partial PDF was downloaded.');

export function boundedExportText(data: TranscriptExport, format: ExportFormat): string {
  const limit = format === 'pdf' ? MAX_PDF_TEXT_BYTES : MAX_EXPORT_BYTES;
  // Every UTF-16 code unit requires at least one UTF-8 byte. Reject oversized
  // source content before allocating another full serialized transcript.
  let chars = data.session.title.length + (format === 'json' || format === 'csv' ? data.session.id.length : 0);
  for (const message of data.messages) {
    chars += message.content.length;
    if (chars > limit) throw sizeError(format);
  }
  if (chars > limit) throw sizeError(format);
  const text = transcriptText(data, format);
  if (text.length > limit || new TextEncoder().encode(text).byteLength > limit) throw sizeError(format);
  return text;
}

export function downloadError(error: unknown): string {
  return error instanceof ExportLimitError ? error.message : 'Could not prepare the download. Try again or choose another format.';
}

const ensureActive = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new DOMException('Download preparation cancelled.', 'AbortError');
};
const yieldToUi = () => new Promise<void>(resolve => setTimeout(resolve, 0));

// Use the platform's fonts so notes in the user's language survive PDF export.
// Draw a bounded number of pages, yielding to the UI after every page so a
// user can cancel before a download is requested. Never put user text in DOM.
async function pdfBlob(text: string, options: PaperOptions, progress: DownloadOptions): Promise<Blob> {
  const { signal, onPage } = progress;
  ensureActive(signal);
  const { jsPDF } = await import('jspdf');
  ensureActive(signal);
  const pdf = new jsPDF({ orientation: options.orientation, format: options.size, unit: 'pt' });
  const w = pdf.internal.pageSize.getWidth(), h = pdf.internal.pageSize.getHeight();
  const canvas = document.createElement('canvas'), scale = 1.5;
  canvas.width = Math.ceil(w * scale); canvas.height = Math.ceil(h * scale);
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('PDF rendering unavailable');
    ctx.scale(scale, scale);
    const margin = 36, lineHeight = 16, maxWidth = w - 2 * margin;
    // Bound each shaping operation even for zero-width Unicode sequences such
    // as combining marks. Long runs are wrapped, not discarded.
    const maxLineUnits = 256;
    const fits = (text: string) => text.length <= maxLineUnits && ctx.measureText(text).width <= maxWidth;
    let y = margin, pages = 0;
    const reset = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#211e28'; ctx.font = '11px sans-serif'; y = margin; };
    const flush = async () => {
      ensureActive(signal);
      if (pages >= MAX_PDF_PAGES) throw pageError();
      if (pages) pdf.addPage();
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.90), 'JPEG', 0, 0, w, h);
      ++pages;
      onPage?.(pages);
      await yieldToUi();
      ensureActive(signal);
      reset();
    };
    function* lines() {
      for (const paragraph of text.split(/\r\n?|\n/)) {
        let buffer = '';
        for (const word of paragraph.match(/\s+|\S+/gu) ?? []) {
          if (fits(buffer + word)) { buffer += word; continue; }
          if (buffer) { yield buffer; buffer = ''; }
          if (fits(word)) { buffer = word; continue; }
          for (const char of word) {
            if (buffer && !fits(buffer + char)) { yield buffer; buffer = ''; }
            buffer += char;
          }
        }
        yield buffer;
      }
    }
    reset();
    for (const line of lines()) {
      if (y + lineHeight > h - margin) await flush();
      // Abort before any new page work following the last permitted page.
      if (pages >= MAX_PDF_PAGES) throw pageError();
      ctx.fillText(line, margin, y); y += lineHeight;
    }
    await flush();
    ensureActive(signal);
    const blob = pdf.output('blob');
    await yieldToUi();
    ensureActive(signal);
    return blob;
  } finally {
    canvas.width = canvas.height = 0;
  }
}

// Resolves when the app asks the platform to download a file, never when
// a file has been confirmed on disk. No filesystem paths or network access.
export async function saveTranscript(data: TranscriptExport, format: ExportFormat, paper: PaperOptions, progress: DownloadOptions = {}) {
  ensureActive(progress.signal);
  const text = boundedExportText(data, format);
  const types = { markdown: 'text/markdown', html: 'text/html', csv: 'text/csv', json: 'application/json' };
  const blob = format === 'pdf' ? await pdfBlob(text, paper, progress) : new Blob([text], { type: types[format] + ';charset=utf-8' });
  ensureActive(progress.signal);
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  try {
    link.href = url; link.download = transcriptFilename(data.session.title, format);
    document.body.appendChild(link);
    ensureActive(progress.signal);
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}
