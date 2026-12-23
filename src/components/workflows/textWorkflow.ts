import { globalRegistry } from '../../tools/registry';
import { getWorkflowTextTool, MAX_WORKFLOW_INPUT } from '../../tools/workflowTextTools';
import type { WorkflowGraph } from './workflowDraft';

export { MAX_WORKFLOW_INPUT };
export const MAX_WORKFLOW_STEPS = 6;

const toolNames = {
  NormalizeWhitespace: 'Workflow.normalizeWhitespace',
  CreateSlug: 'Utility.slugify',
  ToolCall: 'Utility.wordCount',
} as const;

type TransformKind = keyof typeof toolNames;
type Step = { name: (typeof toolNames)[TransformKind]; label: string };
type Plan = { steps: readonly Step[]; problem?: never } | { steps?: never; problem: string };

function isTransform(kind: unknown): kind is TransformKind {
  return typeof kind === 'string' && Object.hasOwn(toolNames, kind);
}

const wiringProblem = 'Connect every step in one chain with one arrow per connection, no branches or cycles.';

function compileTextWorkflow(graph: WorkflowGraph): Plan {
  // Reject large shapes before visiting their nodes or checking their wiring.
  if (graph.nodes.length > MAX_WORKFLOW_STEPS + 1) {
    return { problem: `Use at most ${MAX_WORKFLOW_STEPS} steps after Text input.` };
  }
  if (graph.nodes.some(node => node.type !== 'UserMessage' && !isTransform(node.type))) {
    return { problem: 'Remove unsupported steps. Only Text input, Normalize whitespace, Create slug, and Word count can run.' };
  }
  const starts = graph.nodes.filter(node => node.type === 'UserMessage');
  if (starts.length !== 1 || graph.nodes.length < 2) {
    return { problem: 'Use exactly one Text input and at least one text step.' };
  }
  const start = starts[0];
  if (graph.nodes.some(node => typeof node.id !== 'string' || !node.id || node.id.length > 128)) {
    return { problem: 'Every step needs a valid ID.' };
  }
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  if (byId.size !== graph.nodes.length || graph.edges.length !== graph.nodes.length - 1) return { problem: wiringProblem };
  const incoming = new Set<string>();
  const next = new Map<string, string>();
  for (const edge of graph.edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target) || edge.target === start.id ||
        edge.source === edge.target || next.has(edge.source) || incoming.has(edge.target)) {
      return { problem: wiringProblem };
    }
    next.set(edge.source, edge.target);
    incoming.add(edge.target);
  }
  const visited = new Set([start.id]);
  const steps: Step[] = [];
  let id = next.get(start.id);
  while (id !== undefined) {
    if (visited.has(id)) return { problem: wiringProblem };
    visited.add(id);
    const kind = byId.get(id)?.type;
    if (!isTransform(kind)) return { problem: wiringProblem };
    const name = toolNames[kind];
    const tool = getWorkflowTextTool(name);
    if (!tool) return { problem: 'This build does not include one of the workflow tools.' };
    steps.push({ name, label: tool.label });
    id = next.get(id);
    if (kind === 'ToolCall' && id !== undefined) return { problem: 'Word count must be the last step.' };
  }
  return visited.size === graph.nodes.length ? { steps } : { problem: wiringProblem };
}

export function validateTextWorkflow(graph: WorkflowGraph): string | null {
  return compileTextWorkflow(graph).problem ?? null;
}

type Outcome =
  | { status: 'done'; words: number }
  | { status: 'text'; output: string }
  | { status: 'failed'; message: string }
  | { status: 'cancelled' };
type StepProgress = { step: number; total: number; label: string };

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

export function startTextWorkflow(
  graph: WorkflowGraph, text: string, onStep: (progress: StepProgress) => void = () => {},
) {
  const controller = new AbortController();
  // Work from the bounded, compiled copy. Edits or malformed imports can't
  // insert an unexpected operation once the user has started a run.
  const plan = compileTextWorkflow(graph);
  if (!plan.steps || typeof text !== 'string' || text.length > MAX_WORKFLOW_INPUT || !text.trim()) {
    return {
      stop: () => controller.abort(),
      outcome: Promise.resolve<Outcome>({
        status: 'failed',
        message: plan.problem || `Enter non-blank text of at most ${MAX_WORKFLOW_INPUT.toLocaleString()} characters.`,
      }),
    };
  }

  const { signal } = controller;
  const { steps } = plan;
  activeRuns.set(signal, controller);
  async function execute(): Promise<Outcome> {
    let output = text;
    try {
      for (const [index, step] of steps.entries()) {
        if (signal.aborted) return { status: 'cancelled' };
        onStep({ step: index + 1, total: steps.length, label: step.label });
        const result = await globalRegistry.execute(step.name, { text: output }, {
          sessionId: 'local-text-workflow',
          workingDirectory: '',
          onProgress: () => {},
          signal,
        }, 'interactive-text-workflow');
        if (signal.aborted) return { status: 'cancelled' };
        if (result.errorCode === 'permission_denied') {
          return { status: 'failed', message: index === 0 ? 'Permission denied. Nothing was run.'
            : `Step ${index + 1} (${step.label}) was denied. The workflow stopped without a final result.` };
        }
        if (!result.success) return { status: 'failed', message: `Step ${index + 1} (${step.label}) did not complete.` };
        if (step.name === 'Utility.wordCount') {
          if (typeof result.output !== 'number' || !Number.isSafeInteger(result.output) ||
              result.output < 0 || result.output > output.length) {
            return { status: 'failed', message: 'Word count returned an invalid result.' };
          }
          return { status: 'done', words: result.output };
        }
        if (typeof result.output !== 'string' || result.output.length > MAX_WORKFLOW_INPUT) {
          return { status: 'failed', message: `Step ${index + 1} (${step.label}) returned invalid or oversized text.` };
        }
        output = result.output;
      }
      return { status: 'text', output };
    } catch {
      return signal.aborted
        ? { status: 'cancelled' }
        : { status: 'failed', message: 'The workflow could not be completed.' };
    } finally {
      activeRuns.delete(signal);
    }
  }
  return { stop: () => controller.abort(), outcome: execute() };
}
