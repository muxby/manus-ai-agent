import { describe, expect, it } from 'vitest';
import { clearStalePointerError, type WorkflowEditorError } from '../../src/components/workflows/workflowEditorStatus';

describe('diagram-scoped workflow pointer rejection', () => {
  it('retains the same message for a canonical no-op selection', () => {
    const rejected: WorkflowEditorError = { message: 'That input already has a connection.', pointerDiagram: 'diagram A' };
    expect(clearStalePointerError(rejected, 'diagram A')).toBe(rejected);
  });

  it('retires a rejection after an actual edit and never resurrects it after Undo/Redo', () => {
    const rejected: WorkflowEditorError = { message: 'That input already has a connection.', pointerDiagram: 'diagram A' };
    const retired = clearStalePointerError(rejected, 'diagram B');
    expect(retired).toEqual({ message: '' });
    expect(clearStalePointerError(retired, 'diagram A')).toBe(retired);
    expect(clearStalePointerError(retired, 'diagram B')).toBe(retired);
  });

  it('does not retire ordinary storage, transfer, run or load errors on a diagram change', () => {
    for (const message of ['Could not save on this device.', 'Could not read the saved draft.', 'Workflow could not run.', 'Stored diagram changed.']) {
      const unchanged: WorkflowEditorError = { message };
      expect(clearStalePointerError(unchanged, 'diagram A')).toBe(unchanged);
      expect(clearStalePointerError(unchanged, 'diagram B')).toBe(unchanged);
    }
  });
});
