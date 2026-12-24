import { decodeDraft, prepareDraft, MAX_DRAFT_BYTES, type WorkflowGraph } from './workflowDraft';

export const MAX_TRANSFER_BYTES = MAX_DRAFT_BYTES;

// Both saved and imported diagrams use the same strict bounded v1 decoder.
export function readWorkflowTransfer(raw: string) {
  return decodeDraft(raw);
}

/** Only the explicitly selected diagram fields are exported. */
export function writeWorkflowTransfer(graph: WorkflowGraph) {
  return prepareDraft(graph, true);
}
