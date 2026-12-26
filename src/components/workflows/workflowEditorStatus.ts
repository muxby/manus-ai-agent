/** A refused pointer connection belongs to the diagram that rejected it.
 * Other editor errors (including load/save/run failures) remain ordinary
 * messages with their existing lifetime, independent of diagram edits. */
export type WorkflowEditorError = Readonly<{ message: string; pointerDiagram?: string }>;

export function clearStalePointerError(error: WorkflowEditorError, diagram: string): WorkflowEditorError {
  return error.pointerDiagram !== undefined && error.pointerDiagram !== diagram ? { message: '' } : error;
}
