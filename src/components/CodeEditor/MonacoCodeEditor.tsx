


import React, { useRef, useState, useCallback, useEffect } from 'react';
import Editor, { useMonaco, DiffEditor } from '@monaco-editor/react';

export interface MonacoCodeEditorProps {
  content: string;
  language?: string;
  readOnly?: boolean;
  onChange?: (val: string) => void;
  onSave?: (val: string) => void;
  onRun?: (val: string, language: string) => void;
  height?: string | number;
}

export const MonacoCodeEditor: React.FC<MonacoCodeEditorProps> = ({
  content,
  language = 'javascript',
  readOnly = false,
  onChange,
  onSave,
  onRun,
  height = '400px'
}) => {
  const monaco = useMonaco();
  const [internalValue, setInternalValue] = useState(content);

  useEffect(() => {
    setInternalValue(content);
  }, [content]);

  useEffect(() => {
    if (monaco) {
      monaco.editor.defineTheme('manusTheme', {
        base: 'vs-dark',
        inherit: true,
        rules: [
          { token: 'keyword', foreground: '#A855F7' }, // Purple
          { token: 'string', foreground: '#2DD4BF' },   // Teal
          { token: 'number', foreground: '#F59E0B' },   // Amber
          { token: 'comment', foreground: '#6B7280', fontStyle: 'italic' }, // Gray
        ],
        colors: {
          'editor.background': '#0A0A0B',
          'editor.foreground': '#D1D5DB',
          'editor.lineHighlightBackground': '#1F293780',
          'editorCursor.foreground': '#A855F7',
          'editor.selectionBackground': '#2DD4BF40',
        }
      });
      monaco.editor.setTheme('manusTheme');
    }
  }, [monaco]);

  const handleEditorDidMount = (editor: any, monaco: any) => {
    // Add Ctrl+S command
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      onSave?.(editor.getValue());
    });

    // Add Ctrl+Enter command
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      onRun?.(editor.getValue(), language);
    });
  };

  const handleChange = (value: string | undefined) => {
    const val = value || '';
    setInternalValue(val);
    onChange?.(val);
  };

  return (
    <Editor
      height={height}
      language={language}
      value={internalValue}
      theme="manusTheme"
      options={{
        readOnly,
        minimap: { enabled: false },
        fontSize: 13,
        fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
        scrollBeyondLastLine: false,
        roundedSelection: false,
        padding: { top: 16, bottom: 16 },
        autoIndent: "full",
        formatOnPaste: true,
      }}
      onChange={handleChange}
      onMount={handleEditorDidMount}
      loading={<div className="flex bg-[#0A0A0B] items-center justify-center h-full text-text-tertiary">Loading Editor...</div>}
    />
  );
};

