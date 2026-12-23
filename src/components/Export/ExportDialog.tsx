import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '../ui/dialog';
import { emptyTranscript, transcriptText, type ExportFormat, type TranscriptExport } from '../../lib/sessionTranscriptExport';
import { saveTranscript, type PaperOptions } from '../../lib/saveTranscript';

const formats: [ExportFormat, string][] = [['markdown', 'Markdown'], ['html', 'HTML'], ['json', 'JSON'], ['csv', 'CSV'], ['pdf', 'PDF']];
const selectStyle = 'ml-2 bg-bg-primary border border-border-subtle rounded-lg px-3 py-1.5';

export const ExportDialog = ({ data, onClose }: { data: TranscriptExport; onClose: () => void }) => {
  const [format, setFormat] = useState<ExportFormat>('markdown');
  const [paper, setPaper] = useState<PaperOptions>({ size: 'a4', orientation: 'portrait' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const preview = useMemo(() => transcriptText(data, format), [data, format]);
  const save = async () => {
    setError(false); setSaving(true);
    try { await saveTranscript(data, format, paper); onClose(); }
    catch { setError(true); }
    finally { setSaving(false); }
  };

  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}>
    <DialogContent className="w-full max-w-2xl max-h-[90vh] overflow-auto rounded-2xl border-border-subtle bg-bg-secondary text-text-primary p-6">
      <DialogTitle className="text-lg font-bold">Export session</DialogTitle>
      <DialogDescription className="text-text-secondary">
        {data.session.title} · {data.messages.length} saved chat message{data.messages.length === 1 ? '' : 's'}.
        {' '}Only this session’s saved user and assistant messages are included. Tool logs, workspace files and settings are excluded.
        {' '}Review your conversation before sharing.
      </DialogDescription>
      <label className="text-sm">Format
        <select aria-label="Format" className={selectStyle} value={format} onChange={e => setFormat(e.target.value as ExportFormat)}>
          {formats.map(([id, name]) => <option value={id} key={id}>{name}</option>)}
        </select>
      </label>
      {format === 'pdf' && <div className="flex flex-wrap gap-3 text-sm">
        <label>Page size<select aria-label="Page size" className={selectStyle} value={paper.size} onChange={e => setPaper({ ...paper, size: e.target.value as PaperOptions['size'] })}>
          <option value="a4">A4</option><option value="letter">Letter</option>
        </select></label>
        <label>Orientation<select aria-label="Orientation" className={selectStyle} value={paper.orientation} onChange={e => setPaper({ ...paper, orientation: e.target.value as PaperOptions['orientation'] })}>
          <option value="portrait">Portrait</option><option value="landscape">Landscape</option>
        </select></label>
      </div>}
      <div><p className="mb-2 text-sm font-medium">{format === 'pdf' ? 'PDF text preview' : 'File preview'}</p>
        {!data.messages.length && <p className="mb-2 text-xs text-text-secondary">{emptyTranscript}</p>}
        <pre aria-label="Export preview" className="max-h-56 overflow-y-auto whitespace-pre-wrap break-all rounded-xl border border-border-subtle bg-bg-primary p-3 text-xs text-text-secondary">{preview}</pre>
      </div>
      {error && <p role="alert" className="text-sm text-red-400">Could not prepare the download. Try again or choose another format.</p>}
      <div className="flex justify-end gap-2">
        <button disabled={saving} onClick={onClose} className="text-sm px-4 py-2 text-text-secondary">Cancel</button>
        <button disabled={saving} onClick={save} className="flex items-center gap-2 rounded-lg bg-accent-purple px-4 py-2 text-sm font-medium text-white">
          <Download size={15}/>{saving ? 'Preparing…' : 'Save to disk'}
        </button>
      </div>
    </DialogContent>
  </Dialog>;
};
