import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { snapshotTranscript, transcriptText, type TranscriptExport } from '../../src/lib/sessionTranscriptExport';
import { boundedExportText, downloadError, MAX_EXPORT_BYTES, MAX_PDF_TEXT_BYTES, MAX_PDF_PAGES, saveTranscript } from '../../src/lib/saveTranscript';

const metrics = vi.hoisted(() => ({
  addPage: vi.fn(), addImage: vi.fn(), output: vi.fn(() => new Blob(['%PDF-fixture'], {type:'application/pdf'})),
}));
vi.mock('jspdf', () => ({
  jsPDF: class {
    internal = { pageSize: { getWidth: () => 100, getHeight: () => 120 } };
    addPage = metrics.addPage;
    addImage = metrics.addImage;
    output = metrics.output;
  },
}));

const paper = { size:'a4', orientation:'portrait' } as const;
function transcript(content: string): TranscriptExport {
  return snapshotTranscript({ id:'fixture', title:'Test export', status:'idle', timestamp:0 } as Parameters<typeof snapshotTranscript>[0],
    [{id:'message',role:'user',content,timestamp:0}]);
}

describe('bounded transcript download', () => {
  const click = vi.fn();
  const remove = vi.fn();
  const scale = vi.fn(), fillRect = vi.fn(), fillText = vi.fn();
  const measureText = vi.fn((text:string) => ({width: text.length}));
  const appendChild = vi.fn();
  const canvas = {
    width:0, height:0,
    getContext: vi.fn(() => ({ scale, fillRect, fillText, measureText })),
    toDataURL: vi.fn(() => 'data:image/jpeg;base64,fixture'),
  };
  const anchor = {href:'', download:'', click, remove};
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('document', {
      createElement: (name:string) => name === 'canvas' ? canvas : anchor,
      body: {appendChild},
    });
    vi.stubGlobal('window', {setTimeout:vi.fn()});
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:fixture');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals(); vi.restoreAllMocks();
  });

  it.each(['markdown','html','json','csv'] as const)('retains the complete redacted %s content', format => {
    const data = transcript('sample\napi_key: NOT-A-REAL-KEY');
    expect(boundedExportText(data,format)).toBe(transcriptText(data,format));
    expect(boundedExportText(data,format)).toContain('[redacted]');
    expect(boundedExportText(data,format)).not.toContain('NOT-A-REAL-KEY');
  });
  it('enforces exact UTF-8 byte limit even for multibyte text, not the UTF-16 length', () => {
    const baseline = transcriptText(transcript(''), 'pdf');
    const remaining = MAX_PDF_TEXT_BYTES - new TextEncoder().encode(baseline).length;
    const text = '🌳'.repeat(Math.floor(remaining / 4)) + 'x'.repeat(remaining % 4);
    expect(new TextEncoder().encode(boundedExportText(transcript(text),'pdf')).length).toBe(MAX_PDF_TEXT_BYTES);
    expect(() => boundedExportText(transcript(text+'x'),'pdf')).toThrow('128 KiB');
  });
  it('rejects before download if serialization increases bytes over the limit', async () => {
    // HTML escapes "&" to five bytes; the original string itself is under 2 MiB.
    await expect(saveTranscript(transcript('&'.repeat(MAX_EXPORT_BYTES / 2)), 'html', paper)).rejects.toThrow('2 MiB');
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
  });
  it('refuses unbounded original content before it is serialized', () => {
    expect(() => boundedExportText(transcript('x'.repeat(MAX_EXPORT_BYTES+1)), 'json')).toThrow('2 MiB');
  });
  it('creates precisely one platform download request for a valid transcript', async () => {
    await saveTranscript(transcript('test'), 'json', paper);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(anchor.download).toBe('Manus-Test export.json');
    expect(click).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
  });
  it('a pre-aborted request creates no canvas, URL, or file download', async () => {
    const stop = new AbortController(); stop.abort();
    await expect(saveTranscript(transcript('test'), 'pdf', paper, {signal:stop.signal})).rejects.toMatchObject({name:'AbortError'});
    expect(canvas.getContext).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled(); expect(click).not.toHaveBeenCalled();
  });
  it('cancels during actual page generation before creating a file and releases the canvas', async () => {
    const stop = new AbortController();
    const progress = vi.fn((page:number) => { if(page===1) stop.abort(); });
    await expect(saveTranscript(transcript('test\n'.repeat(10)), 'pdf', paper, {signal:stop.signal,onPage:progress})).rejects.toMatchObject({name:'AbortError'});
    expect(progress).toHaveBeenCalledOnce();
    expect(metrics.addImage).toHaveBeenCalledTimes(1);
    expect(metrics.output).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled(); expect(click).not.toHaveBeenCalled();
    expect(canvas.width).toBe(0); expect(canvas.height).toBe(0);
  });
  it('allows no more than 32 pages; oversized PDF does not output a truncated download', async () => {
    const progress = vi.fn();
    await expect(saveTranscript(transcript('test\n'.repeat(300)), 'pdf', paper, {onPage:progress})).rejects.toThrow('exceed 32 pages');
    expect(progress).toHaveBeenCalledTimes(MAX_PDF_PAGES);
    expect(metrics.addImage).toHaveBeenCalledTimes(MAX_PDF_PAGES);
    expect(metrics.output).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(canvas.width).toBe(0); expect(canvas.height).toBe(0);
  });
  it('successful small PDF prepares all pages and requests just one download', async () => {
    const progress = vi.fn();
    await saveTranscript(transcript('test'), 'pdf', paper, {onPage:progress});
    expect(progress).toHaveBeenCalled();
    expect(metrics.output).toHaveBeenCalledOnce();
    expect(URL.createObjectURL).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    expect(canvas.width).toBe(0); expect(canvas.height).toBe(0);
  });
  it('bounds pathological zero-width text shaping without discarding content', async () => {
    // Fixture canvas treats all zero-width marks as taking no width.
    measureText.mockImplementation(text => ({width: text.replace(/\u200D/g, '').length}));
    try {
      const marks = '\u200D'.repeat(1024);
      await saveTranscript(transcript(marks), 'pdf', paper);
      expect(measureText.mock.calls.every(([text]) => text.length <= 256)).toBe(true);
      const rendered = fillText.mock.calls.map(([text]) => String(text)).join('');
      expect(rendered).toContain(marks);
    } finally {
      measureText.mockImplementation(text => ({width:text.length}));
    }
  });
  it('unexpected framework or local errors cannot leak raw path or data in status', () => {
    expect(downloadError(new Error('fixture secret path: /home/private'))).not.toContain('fixture secret');
  });
});
