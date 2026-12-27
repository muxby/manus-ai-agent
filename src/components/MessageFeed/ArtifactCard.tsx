


import React, { useState } from 'react';
import { Editor } from '@monaco-editor/react';
import { Document, Page, pdfjs } from 'react-pdf';
import { FileCode, FileImage, FileText, File as FileIcon, ExternalLink, Download, Copy, Check } from 'lucide-react';
import { invoke } from '../../lib/tauri';

import { PDF_WORKER_URL } from './localPdfWorkerAsset';

// Same-origin bytes from React-PDF's own exact locked pdfjs-dist.
pdfjs.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL;

interface ArtifactCardProps {
  id: string;
  type: string;
  filename: string;
  filepath: string;
  sizeBytes: number;
  mimeType: string;
  content?: string; // Optional if we pass content directly
}

function formatBytes(bytes: number) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

export function ArtifactCard({ filename, filepath, sizeBytes, mimeType, content }: ArtifactCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const isImage = mimeType.startsWith('image/');
  const isCode = mimeType.startsWith('text/') || mimeType === 'application/json';
  const isPdf = mimeType === 'application/pdf';

  const handleCopy = () => {
    if (content) {
      navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleOpen = () => {
    invoke('shell_open', { path: filepath });
  };

  return (
    <div className="artifact-card border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden bg-white dark:bg-gray-800 my-2 shadow-sm max-w-full">
      <div className="flex items-center justify-between p-3 bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700">
        <div className="flex items-center gap-2 overflow-hidden">
          {isImage ? <FileImage size={18} className="text-blue-500 shrink-0" /> :
           isCode ? <FileCode size={18} className="text-emerald-500 shrink-0" /> :
           isPdf ? <FileText size={18} className="text-red-500 shrink-0" /> :
           <FileIcon size={18} className="text-gray-500 shrink-0" />}
          <span className="font-medium text-sm text-gray-800 dark:text-gray-200 truncate" title={filename}>{filename}</span>
          <span className="text-xs text-gray-500 px-1.5 py-0.5 bg-gray-200 dark:bg-gray-700 rounded block ml-2 shrink-0">
            {formatBytes(sizeBytes)}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {isCode && content && (
            <button onClick={handleCopy} className="p-1.5 hover:bg-gray-200 dark:hover:bg-gray-700 rounded text-gray-500 transition-colors" title="Copy Content">
              {copied ? <Check size={14} className="text-green-500" /> : <Copy size={14} />}
            </button>
          )}
          <button onClick={handleOpen} className="p-1.5 hover:bg-gray-200 dark:hover:bg-gray-700 rounded text-gray-500 transition-colors flex items-center gap-1" title="Open externally">
            <ExternalLink size={14} />
          </button>
        </div>
      </div>

      <div className="artifact-preview relative">
        {isImage && (
          <div className="p-4 flex justify-center bg-gray-100 dark:bg-black/20">
            <img src={`file://${filepath}`} alt={filename} className="max-h-64 object-contain rounded" />
          </div>
        )}

        {isCode && content && (
          <div className="relative">
             <div className={`overflow-hidden ${expanded ? 'h-auto' : 'h-32'}`}>
                <Editor
                  height={expanded ? "400px" : "130px"}
                  defaultLanguage={filename.split('.').pop() || 'text'}
                  value={content}
                  options={{ readOnly: true, minimap: { enabled: false }, scrollBeyondLastLine: false, wordWrap: 'on' }}
                  theme="vs-dark"
                />
             </div>
             {content.split('\\n').length > 7 && (
               <div className={`${expanded ? 'relative' : 'absolute bottom-0'} w-full flex justify-center bg-gradient-to-t from-gray-900 pt-8 pb-2`}>
                  <button onClick={() => setExpanded(!expanded)} className="text-xs text-white bg-gray-800 hover:bg-gray-700 px-3 py-1 rounded-full shadow border border-gray-600 transition-colors">
                    {expanded ? 'Show less' : 'Show more'}
                  </button>
               </div>
             )}
          </div>
        )}

        {isPdf && (
          <div className="p-4 flex justify-center bg-gray-100 dark:bg-black/20 overflow-hidden">
             <div className="border shadow-sm max-h-64 overflow-hidden">
                <Document file={`file://${filepath}`} loading={<div className="p-4 text-xs">Loading PDF...</div>}>
                  <Page pageNumber={1} width={300} renderTextLayer={false} renderAnnotationLayer={false} />
                </Document>
             </div>
          </div>
        )}

        {!isImage && !isCode && !isPdf && (
          <div className="p-6 flex flex-col items-center justify-center text-gray-400">
             <FileIcon size={32} className="mb-2 opacity-50" />
             <span className="text-sm">Preview not available</span>
          </div>
        )}
      </div>
    </div>
  );
}

