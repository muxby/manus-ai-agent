import type { Tool } from './types';
import { SlugifyTool, WordCountTool } from './utilities';
import { keepWorkflowMatchingLines, MAX_WORKFLOW_LITERAL, validWorkflowLiteral } from '../lib/workflowLiteral';
import { splitWorkflowFirstLine } from '../lib/workflowSplit';
import { MIN_WORKFLOW_COPIES, MAX_WORKFLOW_COPIES, validWorkflowCopies, repeatedTextLength, repeatTextWithLF } from '../lib/workflowRepeat';

export const MAX_WORKFLOW_INPUT = 8_192;

const NormalizeTextTool: Tool = {
  name: 'Workflow.normalizeWhitespace',
  category: 'System',
  description: 'Replace consecutive whitespace with one space and trim the ends.',
  requiresConfirmation: true,
  isDestructive: false,
  schema: {
    type: 'object',
    properties: { text: { type: 'string', maxLength: MAX_WORKFLOW_INPUT } },
    required: ['text'],
    additionalProperties: false,
  },
  async execute(input: { text: string }) {
    return { success: true, output: input.text.trim().replace(/\s+/gu, ' '), duration_ms: 0 };
  },
};

// A visible human checkpoint, not a transformation, model call, OS action,
// or general Agent tool. The manual registry presents the exact frozen input.
const ReviewTextTool: Tool = {
  name: 'Workflow.reviewText',
  category: 'System',
  description: 'Review the current local workflow text and pass it through unchanged only after fresh approval.',
  requiresConfirmation: true,
  isDestructive: false,
  schema: {
    type: 'object',
    properties: { text: { type: 'string', maxLength: MAX_WORKFLOW_INPUT } },
    required: ['text'],
    additionalProperties: false,
  },
  async execute(input: { text: string }) {
    return { success: true, output: input.text, duration_ms: 0 };
  },
};

// Exactly one local operation with two named outputs; not an Agent tool.
const SplitFirstLineTool: Tool = {
  name: 'Workflow.splitFirstLine',
  category: 'System',
  description: 'Split at the first CRLF, CR or LF, removing only that delimiter. Return first line and rest separately.',
  requiresConfirmation: true,
  isDestructive: false,
  schema: {
    type: 'object',
    properties: { text: { type: 'string', maxLength: MAX_WORKFLOW_INPUT } },
    required: ['text'],
    additionalProperties: false,
  },
  async execute(input: { text: string }) {
    return { success: true, output: splitWorkflowFirstLine(input.text), duration_ms: 0 };
  },
};

// Use the same explicit line boundary convention in both list operations.
const lines = (text: string) => text.split(/\r\n?|\n/u);

const TrimNonblankLinesTool: Tool = {
  name: 'Workflow.trimNonblankLines',
  category: 'System',
  description: 'Trim whitespace at both ends of every line and remove blank lines. Normalize CRLF/CR to LF.',
  requiresConfirmation: true,
  isDestructive: false,
  schema: {
    type: 'object',
    properties: { text: { type: 'string', maxLength: MAX_WORKFLOW_INPUT } },
    required: ['text'],
    additionalProperties: false,
  },
  async execute(input: { text: string }) {
    const output = lines(input.text).map(line => line.trim()).filter(line => line.length > 0).join('\n');
    return { success: true, output, duration_ms: 0 };
  },
};

const DeduplicateLinesTool: Tool = {
  name: 'Workflow.deduplicateLines',
  category: 'System',
  description: 'Remove exact duplicate lines, preserving the first occurrence and original order. Case and whitespace matter; blank lines are ordinary lines. Normalize CRLF/CR to LF.',
  requiresConfirmation: true,
  isDestructive: false,
  schema: {
    type: 'object',
    properties: { text: { type: 'string', maxLength: MAX_WORKFLOW_INPUT } },
    required: ['text'],
    additionalProperties: false,
  },
  async execute(input: { text: string }) {
    const output = [...new Set(lines(input.text))].join('\n');
    return { success: true, output, duration_ms: 0 };
  },
};

const FilterLinesTool: Tool = {
  name: 'Workflow.filterLines',
  category: 'System',
  description: 'Keep lines containing an exact case-sensitive literal; preserve their order and whitespace, normalize line breaks to LF.',
  requiresConfirmation: true,
  isDestructive: false,
  schema: {
    type: 'object',
    properties: {
      text: { type: 'string', maxLength: MAX_WORKFLOW_INPUT },
      literal: { type: 'string', minLength: 1, maxLength: MAX_WORKFLOW_LITERAL },
    },
    required: ['text', 'literal'],
    additionalProperties: false,
  },
  async execute(input: { text: string; literal: string }) {
    return { success: true, output: keepWorkflowMatchingLines(input.text, input.literal), duration_ms: 0 };
  },
};

const ContainsLiteralTool: Tool = {
  name: 'Workflow.containsLiteral',
  category: 'System',
  description: 'Check whether the entire current text contains the exact case-sensitive literal, returning a Boolean only.',
  requiresConfirmation: true,
  isDestructive: false,
  schema: {
    type: 'object',
    properties: {
      text: { type: 'string', maxLength: MAX_WORKFLOW_INPUT },
      literal: { type: 'string', minLength: 1, maxLength: MAX_WORKFLOW_LITERAL },
    },
    required: ['text', 'literal'],
    additionalProperties: false,
  },
  async execute(input: { text: string; literal: string }) {
    return { success: true, output: input.text.includes(input.literal), duration_ms: 0 };
  },
};

const JoinTextTool: Tool = {
  name: 'Workflow.joinText',
  category: 'System',
  description: 'Join the First and Second text inputs in that order with one newline.',
  requiresConfirmation: true,
  isDestructive: false,
  schema: {
    type: 'object',
    properties: {
      first: { type: 'string', maxLength: MAX_WORKFLOW_INPUT },
      second: { type: 'string', maxLength: MAX_WORKFLOW_INPUT },
    },
    required: ['first', 'second'],
    additionalProperties: false,
  },
  async execute(input: { first: string; second: string }) {
    return { success: true, output: input.first + '\n' + input.second, duration_ms: 0 };
  },
};

type RepeatCopyInput = Readonly<{ original: string; accumulated: string; copy: number; totalCopies: number }>;
const RepeatCopyTool: Tool = {
  name: 'Workflow.appendRepeatCopy',
  category: 'System',
  description: 'Append one exact copy of the original text after one LF; fixed numeric repetition only.',
  requiresConfirmation: true,
  isDestructive: false,
  schema: {
    type: 'object',
    properties: {
      original: { type: 'string', maxLength: MAX_WORKFLOW_INPUT },
      accumulated: { type: 'string', maxLength: MAX_WORKFLOW_INPUT },
      copy: { type: 'integer', minimum: MIN_WORKFLOW_COPIES, maximum: MAX_WORKFLOW_COPIES },
      totalCopies: { type: 'integer', minimum: MIN_WORKFLOW_COPIES, maximum: MAX_WORKFLOW_COPIES },
    },
    required: ['original', 'accumulated', 'copy', 'totalCopies'],
    additionalProperties: false,
  },
  async execute(input: RepeatCopyInput) {
    return { success: true, output: input.accumulated + '\n' + input.original, duration_ms: 0 };
  },
};

type WorkflowTextInput = Readonly<{ text: string }> | Readonly<{ text: string; literal: string }> |
  Readonly<{ first: string; second: string }> | RepeatCopyInput;

// Resolve the exact bounded shape for the fixed manual tool, then own a
// snapshot. Permission waits must not allow an input object to be changed.
export function prepareWorkflowTextInput(name: string, input: unknown): WorkflowTextInput | undefined {
  if (name === ReviewTextTool.name || name === SplitFirstLineTool.name) {
    // Bind the exact own data field, without reading an accessor, hidden
    // content or extra property. No malformed review or split is approved.
    if (!input || typeof input !== 'object') return undefined;
    try {
      const proto = Object.getPrototypeOf(input);
      if (proto !== Object.prototype && proto !== null) return undefined;
      const keys = Reflect.ownKeys(input);
      if (keys.length !== 1 || keys[0] !== 'text') return undefined;
      const descriptor = Object.getOwnPropertyDescriptor(input, 'text');
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value') ||
          typeof descriptor.value !== 'string' || descriptor.value.length > MAX_WORKFLOW_INPUT) return undefined;
      return Object.freeze({text:descriptor.value});
    } catch { return undefined; }
  }
  if (!getWorkflowTextTool(name) || !input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const fields = Object.getOwnPropertyDescriptors(input);
  const keys = Reflect.ownKeys(fields);
  const field = (key: string): string | undefined => {
    const descriptor = Object.hasOwn(fields, key) ? fields[key] : undefined;
    return descriptor && 'value' in descriptor && typeof descriptor.value === 'string' &&
      descriptor.value.length <= MAX_WORKFLOW_INPUT ? descriptor.value : undefined;
  };
  if (name === RepeatCopyTool.name) {
    const original = field('original'), accumulated = field('accumulated');
    const count = (key: string): number | undefined => {
      const descriptor = Object.hasOwn(fields, key) ? fields[key] : undefined;
      return descriptor && 'value' in descriptor && validWorkflowCopies(descriptor.value) ? descriptor.value : undefined;
    };
    const copy = count('copy'), totalCopies = count('totalCopies');
    if (keys.length !== 4 || original === undefined || accumulated === undefined ||
        copy === undefined || totalCopies === undefined || copy > totalCopies ||
        repeatedTextLength(original, totalCopies) > MAX_WORKFLOW_INPUT ||
        accumulated !== repeatTextWithLF(original, copy - 1)) return undefined;
    return Object.freeze({ original, accumulated, copy, totalCopies });
  }
  if (name === JoinTextTool.name) {
    const first = field('first'), second = field('second');
    if (keys.length !== 2 || first === undefined || second === undefined ||
        first.length + 1 + second.length > MAX_WORKFLOW_INPUT) return undefined;
    return Object.freeze({ first, second });
  }
  const text = field('text');
  if (name === FilterLinesTool.name || name === ContainsLiteralTool.name) {
    const literal = field('literal');
    if (keys.length !== 2 || text === undefined || !validWorkflowLiteral(literal)) return undefined;
    return Object.freeze({ text, literal });
  }
  if (keys.length !== 1 || text === undefined) return undefined;
  return Object.freeze({ text });
}

const work = [
  { tool: ReviewTextTool, label: 'Review text', permission: 'workflow:review-text',
    action: 'review the exact current workflow text locally and continue with it unchanged only after your approval' },
  { tool: SplitFirstLineTool, label: 'Split first line', permission: 'workflow:split-first-line',
    action: 'split the exact current workflow text locally into First line and Rest, removing only the first CRLF, CR or LF delimiter' },
  { tool: NormalizeTextTool, label: 'Normalize whitespace', permission: 'workflow:normalize-whitespace',
    action: 'normalize whitespace in this workflow’s text locally' },
  { tool: TrimNonblankLinesTool, label: 'Trim nonblank lines', permission: 'workflow:trim-nonblank-lines',
    action: 'trim each line and remove blank lines from this workflow’s text locally, using LF line breaks' },
  { tool: DeduplicateLinesTool, label: 'Remove duplicate lines', permission: 'workflow:deduplicate-lines',
    action: 'remove exact duplicate lines from this workflow’s text locally, preserving first occurrence and order; case and whitespace matter, including blank lines' },
  { tool: FilterLinesTool, label: 'Keep matching lines', permission: 'workflow:filter-lines',
    action: 'keep only lines containing the configured exact case-sensitive literal locally, preserving line order and spaces' },
  { tool: ContainsLiteralTool, label: 'If text contains', permission: 'workflow:contains-literal',
    action: 'check whether the current workflow text contains the exact case-sensitive literal locally, then use Match or Otherwise' },
  { tool: SlugifyTool, label: 'Create slug', permission: 'workflow:slugify',
    action: 'create a slug from this workflow’s text locally' },
  { tool: RepeatCopyTool, label: 'Repeat text (fixed count)', permission: 'workflow:append-repeat-copy',
    action: 'append one exact copy of the original step text locally, separated by one LF' },
  { tool: JoinTextTool, label: 'Join text', permission: 'workflow:join-text',
    action: 'join the First and Second text inputs in that order with one local line break' },
  { tool: WordCountTool, label: 'Word count', permission: 'workflow:word-count',
    action: 'count words in this workflow’s text locally' },
] as const;

// Fixed implementations, independent of model tools and runtime plugins.
// The workflow cannot look up arbitrary names in the agent registry.
export function getWorkflowTextTool(name: string) {
  return work.find(entry => entry.tool.name === name);
}
