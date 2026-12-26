import { useId } from 'react';
import { filePermissionPreview } from '../layout/filePermissionPreview';

// Results already belong to a completed local run. This field only presents
// that value; an empty result is never replaced with placeholder text.
export function WorkflowFinalTextResult({ content, label }: { content: string; label: string }) {
  const descriptionId = useId();
  const preview = filePermissionPreview(content);
  return <div className="min-w-0 rounded border border-border-subtle bg-bg-primary p-2">
    <p id={descriptionId} className="text-[10px] text-text-tertiary">
      {preview.format === 'empty' ? 'Empty text (0 characters).'
        : preview.format === 'json-string' ? 'Read-only JSON string notation preserves exact CR/LF positions.'
        : 'Read-only exact text. Scroll to review the entire result.'}
    </p>
    <textarea aria-label={label} aria-describedby={descriptionId}
      readOnly tabIndex={0} rows={preview.rows} value={preview.value} spellCheck={false} autoComplete="off"
      dir={preview.format === 'json-string' ? 'ltr' : 'auto'}
      className="nodrag nowheel mt-1 block max-h-28 w-full resize-none overflow-auto whitespace-pre-wrap break-all rounded border border-border-subtle bg-transparent p-1 font-mono text-left text-xs text-text-primary focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent-purple" />
  </div>;
}
