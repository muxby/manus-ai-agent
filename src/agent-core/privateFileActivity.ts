import type { AgentEvent } from './types';

// Once a selected-file action is proposed, its raw result and subsequent
// model reasoning/arguments may contain the approved text. Keep those bytes
// in the current model observation, not in IPC, activity or search records.
const readTools = new Set(['Attachments.readText', 'Workspace.listFiles', 'Workspace.readText', 'Workspace.readLines', 'Workspace.findLiteralLines']);

export function isPrivateFileTool(name: string): boolean {
  return readTools.has(name);
}

export const fileActivityAnswer = 'Selected-file task answer kept in the conversation.';
export const fileActivityError = 'Selected-file task stopped. Check the selection, approval and model access, then try again.';

export function redactPrivateFileTaskEvent(event: AgentEvent): AgentEvent {
  switch (event.type) {
    case 'final_answer': return { ...event, privateFileTask: true, conversationScope: undefined };
    case 'status_change': return { ...event, message: undefined };
    case 'thought': return { ...event, content: 'Selected-file task reasoning not recorded.' };
    case 'tool_call': return { ...event, input: { withheld: true } };
    case 'tool_result': return { ...event, output: event.success
      ? 'Selected-file task result withheld from activity log.' : 'A tool did not complete in this selected-file task.' };
    case 'self_correction': return { ...event, originalError: 'The selected-file task could not complete that step.' };
    case 'stream_text': return { ...event, text: 'Selected-file task stream not recorded.' };
    case 'breakpoint_hit': return { ...event, actionDescription: 'Selected-file task approval', context: undefined };
    case 'task_decomposed': return { ...event, mermaid: 'flowchart TD\nA[Selected-file task plan withheld]' };
    // Permission denial is constructed from the exact registered tool name by
    // Agent, not model/file text. Stop remains visible as a distinct outcome.
    case 'error': return event.code === 'permission_denied'
      || event.message === 'Agent aborted by user' || event.message === 'Agent was aborted by user.'
      ? event : { ...event, message: fileActivityError };
    default: return event;
  }
}
