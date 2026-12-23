import { transcriptText, transcriptFilename } from './sessionTranscriptExport';
import type { ExportFormat, TranscriptExport } from './sessionTranscriptExport';

export interface PaperOptions { size: 'a4' | 'letter'; orientation: 'portrait' | 'landscape' }

// Use the platform's fonts so notes in the user's language survive PDF export.
// Draw one bounded page at a time; never put user content in the live DOM.
async function pdfBlob(text: string, options: PaperOptions): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ orientation: options.orientation, format: options.size, unit: 'pt' });
  const w = pdf.internal.pageSize.getWidth(), h = pdf.internal.pageSize.getHeight();
  const canvas = document.createElement('canvas'), scale = 1.5;
  canvas.width = Math.ceil(w * scale); canvas.height = Math.ceil(h * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('PDF rendering unavailable');
  ctx.scale(scale, scale);
  const margin = 36, lineHeight = 16, maxWidth = w - 2 * margin;
  let y = margin, pages = 0;
  const reset = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#211e28'; ctx.font = '11px sans-serif'; y = margin; };
  const flush = () => {
    if (pages++) pdf.addPage();
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.90), 'JPEG', 0, 0, w, h);
    reset();
  };
  const line = (s: string) => {
    if (y + lineHeight > h - margin) flush();
    ctx.fillText(s, margin, y); y += lineHeight;
  };
  reset();
  for (const paragraph of text.split(/\r\n?|\n/)) {
    let buffer = '';
    for (const word of paragraph.match(/\s+|\S+/gu) ?? []) {
      if (ctx.measureText(buffer + word).width <= maxWidth) { buffer += word; continue; }
      if (buffer) { line(buffer); buffer = ''; }
      if (ctx.measureText(word).width <= maxWidth) { buffer = word; continue; }
      for (const char of word) {
        if (buffer && ctx.measureText(buffer + char).width > maxWidth) { line(buffer); buffer = ''; }
        buffer += char;
      }
    }
    line(buffer);
  }
  flush();
  return pdf.output('blob');
}

export async function saveTranscript(data: TranscriptExport, format: ExportFormat, paper: PaperOptions) {
  const text = transcriptText(data, format);
  const types = { markdown: 'text/markdown', html: 'text/html', csv: 'text/csv', json: 'application/json' };
  const blob = format === 'pdf' ? await pdfBlob(text, paper) : new Blob([text], { type: types[format] + ';charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = transcriptFilename(data.session.title, format);
  document.body.appendChild(link);
  try { link.click(); } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
