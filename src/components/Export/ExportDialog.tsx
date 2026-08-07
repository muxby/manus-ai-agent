


import React, { useState } from 'react';
import { Download, FileText, Code, FileJson, Table, X } from 'lucide-react';

export type ExportFormat = 'markdown' | 'html' | 'pdf' | 'json' | 'csv';

export interface ExportDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onExport: (format: ExportFormat, options: any) => Promise<void>;
  previewData?: Record<ExportFormat, string>;
}

export const ExportDialog: React.FC<ExportDialogProps> = ({
  isOpen,
  onClose,
  onExport,
  previewData
}) => {
  const [step, setStep] = useState(1);
  const [format, setFormat] = useState<ExportFormat>('markdown');
  const [options, setOptions] = useState({
    includeThoughts: true,
    includeToolCalls: true,
    includeArtifacts: true,
    pdfPageSize: 'A4',
    pdfOrientation: 'portrait'
  });
  const [isExporting, setIsExporting] = useState(false);

  if (!isOpen) return null;

  const formats = [
    { id: 'markdown', name: 'Markdown', icon: FileText, desc: 'Beautifully formatted text file' },
    { id: 'html', name: 'HTML', icon: Code, desc: 'Self-contained webpage' },
    { id: 'pdf', name: 'PDF', icon: FileText, desc: 'Print-ready document' },
    { id: 'json', name: 'JSON', icon: FileJson, desc: 'Raw data & restore backup' },
    { id: 'csv', name: 'CSV', icon: Table, desc: 'Tool call spreadsheet' }
  ] as const;

  const handleNext = () => setStep(step + 1);
  const handleBack = () => setStep(step - 1);

  const handleExportClick = async () => {
    setIsExporting(true);
    await onExport(format, options);
    setIsExporting(false);
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-bg-secondary border border-border-subtle w-full max-w-2xl rounded-2xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between p-4 border-b border-border-subtle bg-bg-primary/50">
           <h2 className="text-lg font-bold">Export Session</h2>
           <button onClick={onClose} className="p-1 text-text-tertiary hover:text-text-primary rounded">
             <X size={20} />
           </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {step === 1 && (
            <div className="space-y-4">
              <h3 className="text-sm font-medium text-text-secondary mb-4">Choose Format</h3>
              <div className="grid grid-cols-2 gap-4">
                {formats.map(f => {
                  const Icon = f.icon;
                  return (
                    <button
                      key={f.id}
                      onClick={() => setFormat(f.id)}
                      className={`flex flex-col items-start p-4 border rounded-xl transition-all ${format === f.id ? 'border-accent-purple bg-accent-purple/10' : 'border-border-subtle hover:border-gray-500 bg-bg-primary'}`}
                    >
                      <Icon size={24} className={`mb-3 ${format === f.id ? 'text-accent-purple' : 'text-text-tertiary'}`} />
                      <span className="font-bold">{f.name}</span>
                      <span className="text-xs text-text-tertiary mt-1 text-left">{f.desc}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-6">
              <h3 className="text-sm font-medium text-text-secondary">Configure Options</h3>

              {['markdown', 'html', 'pdf'].includes(format) && (
                <div className="space-y-3">
                  <label className="flex items-center gap-3 p-3 border border-border-subtle rounded-lg bg-bg-primary cursor-pointer hover:border-gray-500 transition-colors">
                    <input
                      type="checkbox"
                      checked={options.includeThoughts}
                      onChange={(e) => setOptions({...options, includeThoughts: e.target.checked})}
                      className="w-4 h-4 rounded text-accent-purple bg-bg-tertiary border-border-subtle focus:ring-accent-purple focus:ring-offset-gray-900"
                    />
                    <div className="flex-1">
                      <span className="block text-sm font-medium">Include Agent Thoughts</span>
                      <span className="block text-xs text-text-tertiary">Export the internal reasoning leading up to responses.</span>
                    </div>
                  </label>
                  <label className="flex items-center gap-3 p-3 border border-border-subtle rounded-lg bg-bg-primary cursor-pointer hover:border-gray-500 transition-colors">
                    <input
                      type="checkbox"
                      checked={options.includeToolCalls}
                      onChange={(e) => setOptions({...options, includeToolCalls: e.target.checked})}
                      className="w-4 h-4 rounded text-accent-purple bg-bg-tertiary border-border-subtle focus:ring-accent-purple focus:ring-offset-gray-900"
                    />
                    <div className="flex-1">
                      <span className="block text-sm font-medium">Include Tool Calls</span>
                      <span className="block text-xs text-text-tertiary">Export inputs and outputs from tool executions.</span>
                    </div>
                  </label>
                  <label className="flex items-center gap-3 p-3 border border-border-subtle rounded-lg bg-bg-primary cursor-pointer hover:border-gray-500 transition-colors">
                    <input
                      type="checkbox"
                      checked={options.includeArtifacts}
                      onChange={(e) => setOptions({...options, includeArtifacts: e.target.checked})}
                      className="w-4 h-4 rounded text-accent-purple bg-bg-tertiary border-border-subtle focus:ring-accent-purple focus:ring-offset-gray-900"
                    />
                    <div className="flex-1">
                      <span className="block text-sm font-medium">Include Artifact Links</span>
                      <span className="block text-xs text-text-tertiary">Append a list of generated files at the end.</span>
                    </div>
                  </label>
                </div>
              )}

              {format === 'pdf' && (
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                     <span className="text-xs font-medium text-text-secondary">Page Size</span>
                     <select
                       value={options.pdfPageSize}
                       onChange={e => setOptions({...options, pdfPageSize: e.target.value as 'A4'})}
                       className="w-full p-2 bg-bg-primary border border-border-subtle rounded-lg text-sm focus:outline-none focus:border-accent-purple"
                     >
                        <option value="A4">A4</option>
                        <option value="Letter">Letter</option>
                     </select>
                  </div>
                  <div className="space-y-2">
                     <span className="text-xs font-medium text-text-secondary">Orientation</span>
                     <select
                       value={options.pdfOrientation}
                       onChange={e => setOptions({...options, pdfOrientation: e.target.value as 'portrait'})}
                       className="w-full p-2 bg-bg-primary border border-border-subtle rounded-lg text-sm focus:outline-none focus:border-accent-purple"
                     >
                        <option value="portrait">Portrait</option>
                        <option value="landscape">Landscape</option>
                     </select>
                  </div>
                </div>
              )}

              {['json', 'csv'].includes(format) && (
                <div className="p-4 bg-bg-tertiary border border-border-subtle rounded-xl text-sm text-text-secondary">
                  No configuration options needed for this format.
                </div>
              )}
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4 h-full flex flex-col">
              <h3 className="text-sm font-medium text-text-secondary">Preview</h3>
              <div className="flex-1 bg-bg-primary rounded-xl border border-border-subtle p-4 overflow-auto font-mono text-xs text-text-secondary whitespace-pre-wrap">
                 {previewData?.[format]?.substring(0, 500) || "Preview generating..."}
                 {previewData?.[format] && previewData[format].length > 500 && "\n\n... (truncated)"}
              </div>
            </div>
          )}
        </div>

        <div className="p-4 border-t border-border-subtle bg-bg-primary/50 flex justify-between items-center shrink-0">
          <div className="flex gap-2">
             {step > 1 && (
               <button onClick={handleBack} className="px-4 py-2 text-sm font-medium hover:bg-bg-tertiary rounded-lg transition-colors">
                 Back
               </button>
             )}
          </div>
          <div className="flex gap-2">
             <button onClick={onClose} className="px-4 py-2 text-sm font-medium text-text-secondary hover:text-text-primary transition-colors">
               Cancel
             </button>
             {step < 3 ? (
               <button onClick={handleNext} className="px-4 py-2 text-sm font-medium bg-text-primary text-bg-primary hover:opacity-90 rounded-lg transition-colors shadow-sm">
                 Next
               </button>
             ) : (
               <button disabled={isExporting} onClick={handleExportClick} className="px-4 py-2 text-sm font-medium bg-accent-purple text-white hover:bg-opacity-90 rounded-lg transition-colors shadow-sm flex items-center gap-2">
                 {isExporting ? <span className="animate-pulse">Exporting...</span> : <><Download size={16} /> Save to Disk</>}
               </button>
             )}
          </div>
        </div>
      </div>
    </div>
  );
};

