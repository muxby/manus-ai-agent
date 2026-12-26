import React from 'react';
import { filePermissionPreview } from './filePermissionPreview';
import { splitWorkflowFirstLine } from '../../lib/workflowSplit';

// Inert exact pair preview. No original text is copied into hidden markup,
// and only the local approved operation may publish the separate outputs.
export function WorkflowSplitTextPreview({content,requestId}:{content:string;requestId:string}) {
  const { firstLine, rest } = splitWorkflowFirstLine(content);
  const boundary = content.slice(firstLine.length, content.length - rest.length);
  const delimiter = boundary === '\r\n' ? 'CRLF' : boundary === '\r' ? 'CR' : boundary === '\n' ? 'LF' : 'None (Rest is empty)';
  const renderPart = (label: string, id: string, value: string) => {
    const preview = filePermissionPreview(value);
    return <div className="min-w-0">
      <p className="font-semibold text-xs">{label}</p>
      <p id={id} className="mt-1 text-xs text-text-tertiary">{preview.format === 'empty' ? 'Empty text (0 characters).'
        : preview.format === 'json-string' ? 'Read-only JSON string notation preserves exact CR/LF positions.'
        : 'Read-only exact text. Scroll to review the entire value.'}</p>
      <textarea key={requestId+id} aria-label={'Exact split '+label.toLowerCase()} aria-describedby={id}
        readOnly tabIndex={0} rows={preview.rows} value={preview.value} spellCheck={false} autoComplete="off"
        dir={preview.format === 'json-string' ? 'ltr' : 'auto'}
        className="my-2 block w-full max-h-28 resize-none overflow-auto whitespace-pre-wrap break-all rounded border border-border-subtle bg-transparent p-1 font-mono text-left text-xs text-text-primary focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent-purple" />
    </div>;
  };
  return <div className="mb-5 min-w-0 rounded-lg border border-border-subtle bg-bg-primary p-3">
    <p className="text-xs text-text-tertiary">Exact proposed split parts · read-only</p>
    <p className="mt-1 text-xs text-text-tertiary">First delimiter to remove: {delimiter}. All other text stays unchanged.</p>
    {renderPart('First line','permission-workflow-split-first-format',firstLine)}
    {renderPart('Rest','permission-workflow-split-rest-format',rest)}
    <p className="text-xs text-text-tertiary">Allow once passes these two exact parts to their separate local steps. Deny or Stop ends the workflow without a final result. No text is sent to a model.</p>
  </div>;
}
