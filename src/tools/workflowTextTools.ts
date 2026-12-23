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

const work = [
  { tool: NormalizeTextTool, label: 'Normalize whitespace', permission: 'workflow:normalize-whitespace',
    action: 'normalize whitespace in this workflow’s text locally' },
  { tool: SlugifyTool, label: 'Create slug', permission: 'workflow:slugify',
    action: 'create a slug from this workflow’s text locally' },
  { tool: WordCountTool, label: 'Word count', permission: 'workflow:word-count',
    action: 'count words in this workflow’s text locally' },
] as const;

// Fixed implementations, independent of model tools and runtime plugins.
// The workflow cannot look up arbitrary names in the agent registry.
export function getWorkflowTextTool(name: string) {
  return work.find(entry => entry.tool.name === name);
}
