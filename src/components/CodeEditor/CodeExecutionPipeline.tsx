


import React, { useState, useEffect } from 'react';
import { MonacoCodeEditor } from './MonacoCodeEditor';
import { IntegratedTerminal } from '../Terminal/IntegratedTerminal';
import { Play, Square, Download, Copy, Clock, CheckIcon, XCircle } from 'lucide-react';
import { invoke } from '../../lib/tauri';

export interface CodeExecutionPipelineProps {
  initialCode: string;
  language: string;
  readOnly?: boolean;
  onCodeChange?: (code: string) => void;
  height?: string | number;
}

export const CodeExecutionPipeline: React.FC<CodeExecutionPipelineProps> = ({
  initialCode,
  language,
  readOnly = false,
  onCodeChange,
  height = '600px'
}) => {
  const [code, setCode] = useState(initialCode);
  const [isEditing, setIsEditing] = useState(!readOnly);
  const [isRunning, setIsRunning] = useState(false);
  const [terminalKey, setTerminalKey] = useState(0); // To force re-mount of terminal on fresh run
  const [durationMs, setDurationMs] = useState(0);
  const [exitCode, setExitCode] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [richOutput, setRichOutput] = useState<{ type: string; data: any } | null>(null);

  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (isRunning) {
      interval = setInterval(() => {
        setDurationMs(prev => prev + 100);
      }, 100);
    }
    return () => clearInterval(interval);
  }, [isRunning]);

  const handleRun = async () => {
    if (isRunning) {
       // Mock kill
       setIsRunning(false);
       setExitCode(137); // SIGKILL
       return;
    }

    setIsRunning(true);
    setDurationMs(0);
    setExitCode(null);
    setTerminalKey(prev => prev + 1); // Reset terminal
    setRichOutput(null);

    try {
      console.log('Running code...', language);

      // Mock simulation of completion after 3s
      setTimeout(() => {
         if (isRunning) {
            setIsRunning(false);
            setExitCode(0);

            // Mock rich output detection
            if (language === 'python' && code.includes('import matplotlib.pyplot')) {
               setRichOutput({ type: 'image', data: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxMDAiIGhlaWdodD0iMTAwIj48cmVjdCB3aWR0aD0iMTAwJSIgaGVpZ2h0PSIxMDAlIiBmaWxsPSIjMkRENEJGIi8+PC9zdmc+' }); // Mock image
            } else if (code.includes('print("{') || code.includes('json.dumps')) {
               setRichOutput({ type: 'json', data: { success: true, count: 42 } });
            } else if (code.includes('pandas') && code.includes('print(df)')) {
               setRichOutput({ type: 'table', data: '| id | name |\\n|---|---|\\n| 1 | Alice |\\n| 2 | Bob |' });
            }
         }
      }, 3000);

    } catch (err) {
      console.error(err);
      setIsRunning(false);
      setExitCode(1);
    }
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    const blob = new Blob([code], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `code.${language === 'python' ? 'py' : language === 'javascript' ? 'js' : 'txt'}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col border border-border-subtle rounded-xl overflow-hidden bg-bg-secondary" style={{ height }}>
      {/* Toolbar */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-border-subtle bg-bg-primary/50">
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-bg-tertiary text-text-secondary border border-border-subtle">
            {language}
          </span>
          <span className="text-xs text-text-tertiary font-mono">
            {code.split('\\n').length} lines
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={handleCopy}
            className="p-1.5 text-text-tertiary hover:text-text-primary rounded hover:bg-bg-tertiary transition-colors"
            title="Copy Code"
          >
            {copied ? <CheckIcon size={14} className="text-green-400" /> : <Copy size={14} />}
          </button>
          <button
            onClick={handleDownload}
            className="p-1.5 text-text-tertiary hover:text-text-primary rounded hover:bg-bg-tertiary transition-colors"
            title="Download File"
          >
            <Download size={14} />
          </button>

          <div className="w-px h-4 bg-border-subtle mx-1"></div>

          {readOnly && (
            <button
              onClick={() => setIsEditing(!isEditing)}
              className={`px-2 py-1 text-xs font-medium rounded transition-colors ${isEditing ? 'bg-accent-purple/20 text-accent-purple' : 'hover:bg-bg-tertiary text-text-secondary'}`}
            >
              {isEditing ? 'Editing' : 'Edit'}
            </button>
          )}

          <button
            onClick={handleRun}
            className={`flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded shadow-sm transition-colors ${
              isRunning
                ? 'bg-red-500/10 text-red-400 hover:bg-red-500/20'
                : 'bg-green-500/10 text-green-400 hover:bg-green-500/20'
            }`}
          >
            {isRunning ? (
              <>
                <Square size={12} fill="currentColor" /> Stop
              </>
            ) : (
              <>
                <Play size={12} fill="currentColor" /> Run
              </>
            )}
          </button>
        </div>
      </div>

      {/* Editor pane (takes up remaining space if terminal is hidden, or 60% if split) */}
      <div className={`flex flex-col ${terminalKey > 0 ? 'h-[60%]' : 'flex-1'} border-b border-border-subtle overflow-hidden`}>
        <MonacoCodeEditor
          content={code}
          language={language}
          readOnly={!isEditing}
          onChange={(val) => {
            setCode(val);
            onCodeChange?.(val);
          }}
          onRun={handleRun}
          height="100%"
        />
      </div>

      {/* Terminal pane (only shown after a run) */}
      {terminalKey > 0 && (
        <div className="h-[40%] flex flex-col bg-[#0A0A0B]">
          <div className="flex items-center justify-between px-3 py-1.5 bg-[#0A0A0B] border-b border-[#1F2937]">
            <span className="text-[11px] font-mono text-[#D1D5DB]">OUTPUT</span>
            <div className="flex items-center gap-3">
              {isRunning && (
                <div className="flex items-center gap-1 text-[11px] font-mono text-[#6B7280]">
                  <Clock size={12} className="animate-pulse" />
                  {(durationMs / 1000).toFixed(1)}s
                </div>
              )}
              {!isRunning && exitCode !== null && (
                <div className={`flex items-center gap-1 text-[11px] font-mono ${exitCode === 0 ? 'text-[#10B981]' : 'text-[#EF4444]'}`}>
                  {exitCode === 0 ? <CheckIcon size={12} /> : <XCircle size={12} />}
                  Exited with {exitCode}
                </div>
              )}
            </div>
          </div>
          <div className="flex-1 flex overflow-hidden">
            <div className={`flex-1 ${richOutput ? 'border-r border-[#1F2937]' : ''}`}>
              <IntegratedTerminal
                 key={terminalKey}
                 className="border-none rounded-none w-full"
              />
            </div>
            {richOutput && (
              <div className="flex-1 bg-[#0A0A0B] overflow-auto p-4 flex flex-col">
                 <span className="text-[10px] font-bold text-text-tertiary mb-3 uppercase tracking-widest border-b border-border-subtle pb-2">Rich Output Result</span>
                 {richOutput.type === 'image' && (
                    <img src={richOutput.data} alt="Plot Output" className="max-w-full h-auto rounded border border-border-subtle" />
                 )}
                 {richOutput.type === 'json' && (
                    <pre className="font-mono text-[11px] text-[#A855F7] whitespace-pre-wrap">{JSON.stringify(richOutput.data, null, 2)}</pre>
                 )}
                 {richOutput.type === 'table' && (
                    <div className="text-[11px] font-mono text-[#D1D5DB] whitespace-pre p-2 bg-[#1F293780] rounded border border-[#1F2937]">{richOutput.data}</div>
                 )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

