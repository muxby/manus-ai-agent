import React from 'react';
import {filePermissionPreview} from './filePermissionPreview';

// The same exact-value presentation already used for local file proposals:
// CR/CRLF requires reversible JSON string notation because DOM textareas
// normalize carriage returns. This is only an inert local review preview.
export function WorkflowReviewTextPreview({content,requestId}:{content:string;requestId:string}) {
  const preview=filePermissionPreview(content);
  return <div className="mb-5 min-w-0 rounded-lg border border-border-subtle bg-bg-primary p-3">
    <p className="text-xs text-text-tertiary">Exact current workflow text · read-only review</p>
    <p id="permission-workflow-review-format" className="mt-1 text-xs text-text-tertiary">
      {preview.format==='empty'?'Empty text (0 characters).':preview.format==='json-string'
        ?'Read-only JSON string notation preserves the exact carriage return and line feed positions. The current text is unchanged.'
        :'Read-only exact text. Scroll to review the entire value.'}
    </p>
    <textarea key={requestId} aria-label="Exact workflow review text" aria-describedby="permission-workflow-review-format"
      readOnly tabIndex={0} rows={preview.rows} value={preview.value} spellCheck={false} autoComplete="off"
      dir={preview.format==='json-string'?'ltr':'auto'}
      className="my-2 block w-full max-h-40 resize-none overflow-auto whitespace-pre-wrap break-all rounded border border-border-subtle bg-transparent p-1 font-mono text-left text-xs text-text-primary focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent-purple" />
    <p className="text-xs text-text-tertiary">Allow once passes this same text to the next local step or final result. Deny or Stop ends the workflow without a final result. No text is sent to a model.</p>
  </div>;
}
