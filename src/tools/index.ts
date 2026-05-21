


import { Tool, ToolContext, ToolResult } from './types';

export const ExecutePythonTool: Tool = {
  name: 'Code.executePython',
  description: 'Executes Python code in a restricted Firejail/Bubblewrap sandbox. Hard timeout: 30s.',
  category: 'Code',
  schema: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] },
  requiresConfirmation: true, // Code execution is risky
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    context.onProgress(`Spinning up Python sandbox...`);

    // Support signal cancellation
    if (context.signal.aborted) {
      return { success: false, output: null, error: 'Cancelled', duration_ms: 0 };
    }

    return { success: true, output: `[Mock Python Output]\
stdout: Hello World\
stderr: `, duration_ms: 0 };
  }
};

export const ExecuteNodeTool: Tool = {
  name: 'Code.executeNode',
  description: 'Executes Node.js code with a secondary VM2 sandbox layer.',
  category: 'Code',
  schema: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] },
  requiresConfirmation: true,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    context.onProgress(`Executing JS in vm2...`);
    return { success: true, output: `[Mock Node Output]`, duration_ms: 0 };
  }
};

export const ExecuteBashTool: Tool = {
  name: 'Code.executeBash',
  description: 'Executes a bash/sh command with --no-profile in a restricted environment.',
  category: 'Code',
  schema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
  requiresConfirmation: true,
  isDestructive: true, // Bash can be destructive
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    context.onProgress(`Running bash command: ${input.command}...`);
    return { success: true, output: `[Mock Bash Output]`, duration_ms: 0 };
  }
};

