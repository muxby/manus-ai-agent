


import React, { useEffect, useRef, useState } from 'react';
import { DiffEditor, useMonaco } from '@monaco-editor/react';
import { ChevronDown, ChevronUp, Check, X } from 'lucide-react';

export interface FileDiffViewerProps {
  original: string;
  modified: string;
  language?: string;
  onAcceptAll?: () => void;
  onRejectAll?: () => void;
  height?: string | number;
}

export const FileDiffViewer: React.FC<FileDiffViewerProps> = ({
  original,
  modified,
  language = 'javascript',
  onAcceptAll,
  onRejectAll,
  height = '400px'
}) => {
  const monaco = useMonaco();
  const diffEditorRef = useRef<any>(null);
  const [changes, setChanges] = useState<any[]>([]);
  const [currentChangeIndex, setCurrentChangeIndex] = useState(-1);

  useEffect(() => {
    if (monaco) {
      monaco.editor.defineTheme('manusDiffTheme', {
        base: 'vs-dark',
        inherit: true,
        rules: [],
        colors: {
          'editor.background': '#0A0A0B',
          'diffEditor.insertedTextBackground': '#10B98133', // Green
          'diffEditor.removedTextBackground': '#EF444433', // Red
          'editor.lineHighlightBackground': '#1F293780',
        }
      });
      monaco.editor.setTheme('manusDiffTheme');
    }
  }, [monaco]);

  const handleEditorDidMount = (editor: any) => {
    diffEditorRef.current = editor;

    editor.onDidUpdateDiff(() => {
      const lineChanges = editor.getLineChanges();
      if (lineChanges) {
        setChanges(lineChanges);
        if (lineChanges.length > 0 && currentChangeIndex === -1) {
          setCurrentChangeIndex(0);
          navigateToChange(editor, lineChanges[0]);
        }
      }
    });
  };

  const navigateToChange = (editor: any, change: any) => {
    if (!editor || !change) return;
    const modifiedEditor = editor.getModifiedEditor();
    modifiedEditor.revealLineInCenter(change.modifiedStartLineNumber);
    modifiedEditor.setPosition({ lineNumber: change.modifiedStartLineNumber, column: 1 });
  };

  const nextChange = () => {
    if (changes.length > 0) {
      const nextIdx = (currentChangeIndex + 1) % changes.length;
      setCurrentChangeIndex(nextIdx);
      navigateToChange(diffEditorRef.current, changes[nextIdx]);
    }
  };

  const prevChange = () => {
    if (changes.length > 0) {
      const prevIdx = (currentChangeIndex - 1 + changes.length) % changes.length;
      setCurrentChangeIndex(prevIdx);
      navigateToChange(diffEditorRef.current, changes[prevIdx]);
    }
  };

  return (
    <div className="flex flex-col h-full border border-border-subtle rounded-xl overflow-hidden bg-[#0A0A0B]">
      <div className="flex items-center justify-between px-4 py-2 border-b border-border-subtle bg-bg-secondary">
        <div className="flex items-center gap-3">
          <span className="text-sm font-medium text-text-secondary">Review Changes</span>
          {changes.length > 0 && (
            <div className="flex items-center gap-1 bg-bg-tertiary rounded px-2 py-0.5 border border-border-subtle">
               <span className="text-xs text-text-tertiary">
                 {currentChangeIndex + 1} of {changes.length} chunks
               </span>
               <div className="flex items-center ml-2 border-l border-border-subtle pl-1">
                 <button onClick={prevChange} className="p-0.5 text-text-tertiary hover:text-text-primary"><ChevronUp size={14} /></button>
                 <button onClick={nextChange} className="p-0.5 text-text-tertiary hover:text-text-primary"><ChevronDown size={14} /></button>
               </div>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          {onRejectAll && (
            <button
              onClick={onRejectAll}
              className="px-3 py-1.5 text-xs font-medium text-red-400 hover:text-red-300 hover:bg-red-400/10 rounded transition-colors"
            >
              Reject All
            </button>
          )}
          {onAcceptAll && (
            <button
              onClick={onAcceptAll}
              className="px-3 py-1.5 text-xs font-medium bg-accent-purple text-white rounded hover:bg-opacity-90 transition-colors shadow-sm"
            >
              Accept All
            </button>
          )}
        </div>
      </div>
      <div className="flex-1" style={{ height }}>
        <DiffEditor
          height="100%"
          language={language}
          original={original}
          modified={modified}
          theme="manusDiffTheme"
          onMount={handleEditorDidMount}
          options={{
            renderSideBySide: true,
            minimap: { enabled: false },
            fontSize: 13,
            fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
            readOnly: true,
            scrollBeyondLastLine: false,
          }}
          loading={<div className="flex bg-[#0A0A0B] items-center justify-center h-full text-text-tertiary">Loading Diff Viewer...</div>}
        />
      </div>
    </div>
  );
};

