import type { Tool } from './types';
import { SlugifyTool, WordCountTool } from './utilities';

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

type WorkflowTextInput = Readonly<{ text: string }> | Readonly<{ first: string; second: string }>;

// Resolve the exact bounded shape for the fixed manual tool, then own a
// snapshot. Permission waits must not allow an input object to be changed.
export function prepareWorkflowTextInput(name: string, input: unknown): WorkflowTextInput | undefined {
  if (!getWorkflowTextTool(name) || !input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const fields = Object.getOwnPropertyDescriptors(input);
  const keys = Reflect.ownKeys(fields);
  const field = (key: string): string | undefined => {
    const descriptor = Object.hasOwn(fields, key) ? fields[key] : undefined;
    return descriptor && 'value' in descriptor && typeof descriptor.value === 'string' &&
      descriptor.value.length <= MAX_WORKFLOW_INPUT ? descriptor.value : undefined;
  };
  if (name === JoinTextTool.name) {
    const first = field('first'), second = field('second');
    if (keys.length !== 2 || first === undefined || second === undefined ||
        first.length + 1 + second.length > MAX_WORKFLOW_INPUT) return undefined;
    return Object.freeze({ first, second });
  }
  const text = field('text');
  if (keys.length !== 1 || text === undefined) return undefined;
  return Object.freeze({ text });
}

const work = [
  { tool: NormalizeTextTool, label: 'Normalize whitespace', permission: 'workflow:normalize-whitespace',
    action: 'normalize whitespace in this workflow’s text locally' },
  { tool: SlugifyTool, label: 'Create slug', permission: 'workflow:slugify',
    action: 'create a slug from this workflow’s text locally' },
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
