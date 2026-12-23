import { globalRegistry, MAX_WORKFLOW_INPUT } from '../../tools/registry';
import type { WorkflowGraph } from './workflowDraft';

export { MAX_WORKFLOW_INPUT };

export function validateTextWorkflow(graph: WorkflowGraph): string | null {
  if (graph.nodes.some(node => node.type !== 'UserMessage' && node.type !== 'ToolCall')) {
    return 'Remove unsupported steps. Only Text input and Word count are available.';
  }
  const start = graph.nodes.find(node => node.type === 'UserMessage');
  const finish = graph.nodes.find(node => node.type === 'ToolCall');
  if (graph.nodes.length !== 2 || !start || !finish || start.id === finish.id) {
    return 'Use exactly one Text input and one Word count step.';
  }
  const [edge] = graph.edges;
  if (graph.edges.length !== 1 || edge.source !== start.id || edge.target !== finish.id) {
    return 'Connect Text input to Word count with one arrow and no other connections.';
  }
  return null;
}

type Outcome =
  | { status: 'done'; words: number }
  | { status: 'failed'; message: string }
  | { status: 'cancelled' };

const activeRuns = new Map<AbortSignal, AbortController>();

export function canStopTextWorkflow(signal?: AbortSignal): boolean {
  return Boolean(signal && activeRuns.has(signal));
}

export function stopTextWorkflow(signal?: AbortSignal): boolean {
  const active = signal && activeRuns.get(signal);
  if (!active) return false;
  active.abort();
  return true;
}

export function startTextWorkflow(graph: WorkflowGraph, text: string) {
  const controller = new AbortController();
  const validation = validateTextWorkflow(graph);
  if (validation || !text.trim() || text.length > MAX_WORKFLOW_INPUT) {
    return {
      stop: () => controller.abort(),
      outcome: Promise.resolve<Outcome>({
        status: 'failed',
        message: validation || `Enter 1–${MAX_WORKFLOW_INPUT.toLocaleString()} characters to count.`,
      }),
    };
  }

  const { signal } = controller;
  activeRuns.set(signal, controller);
  async function execute(): Promise<Outcome> {
    try {
      // This manual feature is deliberately deterministic. No model, workspace,
      // external request or caller-supplied tool name is reachable.
      const result = await globalRegistry.execute('Utility.wordCount', { text }, {
        sessionId: 'local-word-count-workflow',
        workingDirectory: '',
        onProgress: () => {},
        signal,
      }, 'interactive-word-count-workflow');
      if (signal.aborted) return { status: 'cancelled' };
      if (result.errorCode === 'permission_denied') return { status: 'failed', message: 'Permission denied. Nothing was run.' };
      if (!result.success || typeof result.output !== 'number' ||
          !Number.isSafeInteger(result.output) || result.output < 0) {
        return { status: 'failed', message: 'The word count could not be completed.' };
      }
      return { status: 'done', words: result.output };
    } catch {
      return signal.aborted
        ? { status: 'cancelled' }
        : { status: 'failed', message: 'The word count could not be completed.' };
    } finally {
      activeRuns.delete(signal);
    }
  }
  return { stop: () => controller.abort(), outcome: execute() };
}
