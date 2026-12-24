import { globalRegistry } from '../../tools/registry';
import { getWorkflowTextTool, MAX_WORKFLOW_INPUT } from '../../tools/workflowTextTools';
import type { WorkflowGraph } from './workflowDraft';
import { keepWorkflowMatchingLines, MAX_WORKFLOW_LITERAL, validWorkflowLiteral } from '../../lib/workflowLiteral';

export { MAX_WORKFLOW_INPUT };
export const MAX_WORKFLOW_STEPS = 6;

const toolNames = {
  NormalizeWhitespace: 'Workflow.normalizeWhitespace',
  TrimNonblankLines: 'Workflow.trimNonblankLines',
  DeduplicateLines: 'Workflow.deduplicateLines',
  FilterLines: 'Workflow.filterLines',
  CreateSlug: 'Utility.slugify',
  ToolCall: 'Utility.wordCount',
  JoinText: 'Workflow.joinText',
} as const;

type TransformKind = keyof typeof toolNames;
type Step = { id: string; parents: readonly string[]; name: (typeof toolNames)[TransformKind]; label: string; literal?: string };
type Plan = { root: string; steps: readonly Step[]; leaves: readonly string[]; problem?: never }
  | { steps?: never; problem: string };

function isTransform(kind: unknown): kind is TransformKind {
  return typeof kind === 'string' && Object.hasOwn(toolNames, kind);
}

const wiringProblem = 'Connect every step from Text input: exactly one parent per ordinary step, one arrow per input, and no cycles. Join text needs distinct First and Second parents.';

function compileTextWorkflow(graph: WorkflowGraph): Plan {
  if (graph.nodes.length > MAX_WORKFLOW_STEPS + 1) {
    return { problem: 'Use at most ' + MAX_WORKFLOW_STEPS + ' steps after Text input.' };
  }
  if (graph.nodes.some(node => node.type !== 'UserMessage' && !isTransform(node.type))) {
    return { problem: 'Remove unsupported steps. Only Text input, Normalize whitespace, Trim nonblank lines, Remove duplicate lines, Keep matching lines, Create slug, Join text, and Word count can run.' };
  }
  if (graph.nodes.some(node => node.type !== 'FilterLines' && node.data && Object.hasOwn(node.data, 'filterLiteral'))) {
    return { problem: 'A matching literal belongs only to a Keep matching lines step.' };
  }
  if (graph.nodes.some(node => node.type === 'FilterLines' && !validWorkflowLiteral(node.data?.filterLiteral))) {
    return { problem: `Configure each Keep matching lines step with a nonempty single-line literal of at most ${MAX_WORKFLOW_LITERAL} characters.` };
  }
  const starts = graph.nodes.filter(node => node.type === 'UserMessage');
  if (starts.length !== 1 || graph.nodes.length < 2) return { problem: 'Use exactly one Text input and at least one text step.' };
  const start = starts[0];
  if (graph.nodes.some(node => typeof node.id !== 'string' || !node.id || node.id.length > 128)) {
    return { problem: 'Every step needs a valid ID.' };
  }
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const joinCount = graph.nodes.filter(node => node.type === 'JoinText').length;
  if (byId.size !== graph.nodes.length || graph.edges.length !== graph.nodes.length - 1 + joinCount) return { problem: wiringProblem };
  const parents = new Map<string, Map<string, string>>();
  const children = new Map<string, string[]>();
  const edgeIds = new Set<string>();
  for (const edge of graph.edges) {
    if (typeof edge.id !== 'string' || !edge.id || edge.id.length > 128 || edgeIds.has(edge.id) ||
        !byId.has(edge.source) || !byId.has(edge.target) || edge.target === start.id ||
        edge.source === edge.target || edge.sourceHandle != null) return { problem: wiringProblem };
    if (byId.get(edge.source)?.type === 'ToolCall') return { problem: 'Word count must be the last step of its branch.' };
    const joining = byId.get(edge.target)?.type === 'JoinText';
    if (joining ? edge.targetHandle !== 'first' && edge.targetHandle !== 'second' : edge.targetHandle != null) {
      return { problem: wiringProblem };
    }
    const port = joining ? edge.targetHandle! : 'input';
    const inputPorts = parents.get(edge.target) ?? new Map<string, string>();
    if (inputPorts.has(port) || [...inputPorts.values()].includes(edge.source)) return { problem: wiringProblem };
    edgeIds.add(edge.id);
    inputPorts.set(port, edge.source);
    parents.set(edge.target, inputPorts);
    const list = children.get(edge.source) ?? [];
    list.push(edge.target);
    children.set(edge.source, list);
  }

  // Each port is required before any operation is offered for approval.
  // Explicit port order is data order, not drawing or execution order.
  const orderedParents = new Map<string, readonly string[]>();
  for (const node of graph.nodes) {
    if (node.id === start.id) continue;
    const inputs = parents.get(node.id);
    const wanted = node.type === 'JoinText' ? ['first', 'second'] : ['input'];
    if (!inputs || inputs.size !== wanted.length || wanted.some(port => !inputs.has(port))) return { problem: wiringProblem };
    orderedParents.set(node.id, wanted.map(port => inputs.get(port)!));
  }

  // Sequential Kahn traversal; ready steps sort by stable ID. Joining
  // becomes ready only after *both* distinct upstream steps complete.
  const pending = new Map([...orderedParents].map(([id, list]) => [id, list.length]));
  const visited = new Set<string>();
  const ready = [start.id];
  const steps: Step[] = [];
  const leaves: string[] = [];
  while (ready.length) {
    const id = ready.shift()!;
    if (visited.has(id) || (id !== start.id && pending.get(id) !== 0)) return { problem: wiringProblem };
    visited.add(id);
    const next = children.get(id) ?? [];
    if (id !== start.id) {
      const inputs = orderedParents.get(id)!;
      if (inputs.some(parent => !visited.has(parent))) return { problem: wiringProblem };
      const kind = byId.get(id)?.type;
      if (!isTransform(kind)) return { problem: wiringProblem };
      const name = toolNames[kind];
      const tool = getWorkflowTextTool(name);
      if (!tool) return { problem: 'This build does not include one of the workflow tools.' };
      const literal = kind === 'FilterLines' ? byId.get(id)!.data.filterLiteral : undefined;
      steps.push({ id, parents: inputs, name, label: tool.label, ...(literal !== undefined ? { literal } : {}) });
      if (!next.length) leaves.push(id);
    }
    for (const child of next) {
      const remaining = pending.get(child);
      if (!remaining || visited.has(child)) return { problem: wiringProblem };
      pending.set(child, remaining - 1);
      if (remaining === 1) ready.push(child);
    }
    ready.sort();
  }
  return visited.size === graph.nodes.length ? { root: start.id, steps, leaves } : { problem: wiringProblem };
}
export function validateTextWorkflow(graph: WorkflowGraph): string | null {
  return compileTextWorkflow(graph).problem ?? null;
}

type Value = { status: 'done'; words: number } | { status: 'text'; output: string };
type BranchOutput = { step: number; label: string } & Value;
type Outcome =
  | Value
  | { status: 'branches'; outputs: readonly BranchOutput[] }
  | { status: 'failed'; message: string }
  | { status: 'cancelled' };
type StepProgress = { step: number; total: number; label: string };

const activeRuns = new Map<AbortSignal, AbortController>();

export function canStopTextWorkflow(signal?: AbortSignal): boolean {
  return Boolean(signal && !signal.aborted && activeRuns.has(signal));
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
  if (!('root' in plan) || typeof text !== 'string' || text.length > MAX_WORKFLOW_INPUT || !text.trim()) {
    return {
      stop: () => controller.abort(),
      outcome: Promise.resolve<Outcome>({
        status: 'failed',
        message: plan.problem || `Enter non-blank text of at most ${MAX_WORKFLOW_INPUT.toLocaleString()} characters.`,
      }),
    };
  }

  const { signal } = controller;
  const { root, steps, leaves } = plan;
  activeRuns.set(signal, controller);
  async function execute(): Promise<Outcome> {
    const values = new Map<string, Value>([[root, { status: 'text', output: text }]]);
    const outputs: BranchOutput[] = [];
    try {
      for (const [index, step] of steps.entries()) {
        if (signal.aborted) return { status: 'cancelled' };
        const first = values.get(step.parents[0]);
        if (!first || first.status !== 'text') return { status: 'failed', message: 'A branch dependency is missing text.' };
        let input: { text: string } | { text: string; literal: string } | { first: string; second: string };
        if (step.name === 'Workflow.joinText') {
          const second = values.get(step.parents[1]);
          if (step.parents.length !== 2 || !second || second.status !== 'text') {
            return { status: 'failed', message: 'Join text needs both approved text dependencies.' };
          }
          if (first.output.length + 1 + second.output.length > MAX_WORKFLOW_INPUT) {
            return { status: 'failed', message: 'Join text would exceed the workflow text limit.' };
          }
          input = { first: first.output, second: second.output };
        } else {
          if (step.parents.length !== 1) return { status: 'failed', message: 'A text step needs exactly one parent.' };
          if (step.name === 'Workflow.filterLines') {
            if (!validWorkflowLiteral(step.literal)) return { status: 'failed', message: 'The filter literal is invalid.' };
            input = { text: first.output, literal: step.literal };
          } else input = { text: first.output };
        }
        onStep({ step: index + 1, total: steps.length, label: step.label });
        const result = await globalRegistry.execute(step.name, input, {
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
        let value: Value;
        if (step.name === 'Utility.wordCount') {
          if (typeof result.output !== 'number' || !Number.isSafeInteger(result.output) ||
              result.output < 0 || result.output > first.output.length) {
            return { status: 'failed', message: 'Word count returned an invalid result.' };
          }
          value = { status: 'done', words: result.output };
        } else {
          if (typeof result.output !== 'string' || result.output.length > MAX_WORKFLOW_INPUT) {
            return { status: 'failed', message: 'Step ' + (index + 1) + ' (' + step.label + ') returned invalid or oversized text.' };
          }
          if ('first' in input && result.output !== input.first + '\n' + input.second) {
            return { status: 'failed', message: 'Join text returned an unexpected ordered result.' };
          }
          if ('literal' in input && result.output !== keepWorkflowMatchingLines(input.text, input.literal)) {
            return { status: 'failed', message: 'Keep matching lines returned an unexpected result.' };
          }
          value = { status: 'text', output: result.output };
        }
        values.set(step.id, value);
        if (leaves.includes(step.id)) outputs.push({ step: index + 1, label: step.label, ...value });
      }
      if (signal.aborted) return { status: 'cancelled' };
      // Retain the existing single-leaf API for old saved linear workflows.
      if (outputs.length === 1) return values.get(leaves[0])!;
      return { status: 'branches', outputs };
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
