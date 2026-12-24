import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '../ui/dialog';
import { emptyTranscript, type ExportFormat, type TranscriptExport } from '../../lib/sessionTranscriptExport';
import { boundedExportText, downloadError, DOWNLOAD_REQUESTED, MAX_EXPORT_PREVIEW_CHARS, MAX_PDF_PAGES, saveTranscript, type PaperOptions } from '../../lib/saveTranscript';

const formats: [ExportFormat, string][] = [['markdown', 'Markdown'], ['html', 'HTML'], ['json', 'JSON'], ['csv', 'CSV'], ['pdf', 'PDF']];
const selectStyle = 'ml-2 bg-bg-primary border border-border-subtle rounded-lg px-3 py-1.5 disabled:opacity-50';

export const ExportDialog = ({ data, onClose }: { data: TranscriptExport; onClose: () => void }) => {
  const [format, setFormat] = useState<ExportFormat>('markdown');
  const [paper, setPaper] = useState<PaperOptions>({ size: 'a4', orientation: 'portrait' });
  const [saving, setSaving] = useState(false);
  const [pages, setPages] = useState(0);
  const [requested, setRequested] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, []);
  const preview = useMemo(() => {
    try { return { text: boundedExportText(data, format), issue: '' }; }
    catch (error) { return { text: '', issue: downloadError(error) }; }
  }, [data, format]);
  const clearResult = () => { setError(''); setRequested(false); setPages(0); };
  const cancel = () => {
    pending.current?.abort();
    pending.current = null;
    onClose();
  };
  const save = async () => {
    if (pending.current || preview.issue) return;
    const controller = new AbortController();
    pending.current = controller;
    clearResult(); setSaving(true);
    try {
      await saveTranscript(data, format, paper, {
        signal: controller.signal,
        onPage: count => { if (pending.current === controller) setPages(count); },
      });
      if (pending.current === controller) setRequested(true);
    } catch (error) {
      if (pending.current === controller && !controller.signal.aborted) setError(downloadError(error));
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setSaving(false);
      }
    }
  };

  return <Dialog open onOpenChange={open => { if (!open) cancel(); }}>
    <DialogContent className="w-full max-w-2xl max-h-[90vh] overflow-auto rounded-2xl border-border-subtle bg-bg-secondary text-text-primary p-6">
      <DialogTitle className="text-lg font-bold">Export session</DialogTitle>
      <DialogDescription className="text-text-secondary">
        {data.session.title} · {data.messages.length} saved chat message{data.messages.length === 1 ? '' : 's'}.
        {' '}Only this session’s saved user and assistant messages are included, including any visible file or note-based answers. Separate source files, tool logs and settings are excluded.
        {data.messages.some(message => message.source === 'verified-note-lookup') &&
          ' Verified local lookup values are included as visible chat answers, with their source label; no hidden note fields are added.'}
        {' '}Review your conversation before sharing.
      </DialogDescription>
      <label className="text-sm">Format
        <select aria-label="Format" className={selectStyle} disabled={saving} value={format} onChange={e => { clearResult(); setFormat(e.target.value as ExportFormat); }}>
          {formats.map(([id, name]) => <option value={id} key={id}>{name}</option>)}
        </select>
      </label>
      {format === 'pdf' && <>
        <div className="flex flex-wrap gap-3 text-sm">
          <label>Page size<select aria-label="Page size" className={selectStyle} disabled={saving} value={paper.size} onChange={e => { clearResult(); setPaper({ ...paper, size: e.target.value as PaperOptions['size'] }); }}>
            <option value="a4">A4</option><option value="letter">Letter</option>
          </select></label>
          <label>Orientation<select aria-label="Orientation" className={selectStyle} disabled={saving} value={paper.orientation} onChange={e => { clearResult(); setPaper({ ...paper, orientation: e.target.value as PaperOptions['orientation'] }); }}>
            <option value="portrait">Portrait</option><option value="landscape">Landscape</option>
          </select></label>
        </div>
        <p className="text-xs text-text-tertiary">PDF uses page images, not selectable text. Up to {MAX_PDF_PAGES} pages and 128 KiB of text; other formats support files up to 2 MiB.</p>
      </>}
      <div><p className="mb-2 text-sm font-medium">{format === 'pdf' ? 'PDF text preview' : 'File preview'}</p>
        {!data.messages.length && <p className="mb-2 text-xs text-text-secondary">{emptyTranscript}</p>}
        {!preview.issue && <>
          {preview.text.length > MAX_EXPORT_PREVIEW_CHARS && <p className="mb-2 text-xs text-text-secondary">Showing only the first 32,768 characters of this preview. The download contains the complete selected transcript, subject to the format limits.</p>}
          <pre aria-label="Export preview" className="max-h-56 overflow-y-auto whitespace-pre-wrap break-all rounded-xl border border-border-subtle bg-bg-primary p-3 text-xs text-text-secondary">{preview.text.slice(0, MAX_EXPORT_PREVIEW_CHARS)}</pre>
        </>}
      </div>
      {(preview.issue || error) && <p role="alert" className="text-sm text-red-400">{preview.issue || error}</p>}
      {saving && <p role="status" className="text-sm text-text-secondary">{pages ? `Prepared ${pages} PDF page${pages === 1 ? '' : 's'}…` : 'Preparing download…'} You may cancel before the download is requested.</p>}
      {requested && <p role="status" className="text-sm text-text-secondary">{DOWNLOAD_REQUESTED}</p>}
      <div className="flex justify-end gap-2">
        <button onClick={cancel} className="text-sm px-4 py-2 text-text-secondary">{saving ? 'Cancel preparation' : requested ? 'Done' : 'Cancel'}</button>
        {!requested && <button disabled={saving || !!preview.issue} onClick={save} className="flex items-center gap-2 rounded-lg bg-accent-purple px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
          <Download size={15}/>{saving ? 'Preparing…' : 'Request download'}
        </button>}
      </div>
    </DialogContent>
  </Dialog>;
};
