/**
 * Code Execution Tools with Configurable Sandbox Timeouts
 * Task 9: Uses SandboxConfigService for timeouts
 */

import { Tool, ToolContext, ToolResult } from '../types';
import { invoke } from '../../lib/tauri';
import { sandboxConfigService } from '../../sandbox/SandboxConfigService';

// Removed hardcoded TIMEOUT_MS - now uses configurable sandbox timeouts

export const ExecutePythonTool: Tool = {
  name: 'Code.executePython',
  description: 'Execute arbitrary Python 3 code in a subprocess. Use for calculations, data analysis, and scripts.',
  category: 'Code',
  schema: {
    type: 'object',
    properties: {
      code: { type: 'string', description: 'Python 3 code to execute' },
    },
    required: ['code'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    context.onProgress('Executing Python code...');

    // Use configurable timeout from sandbox config
    const timeoutMs = sandboxConfigService.getResolved(context.sessionId).getTimeout('python');
    const timeoutSeconds = Math.floor(timeoutMs / 1000);

    try {
      const result = await invoke('execute_python', { code: input.code, timeout: timeoutSeconds });
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      const errorMessage = typeof e === 'string' ? e : e.message || 'Unknown error';
      return { success: false, output: null, error: errorMessage, duration_ms: Date.now() - startTime };
    }
  },
};

export const ExecuteNodeTool: Tool = {
  name: 'Code.executeNode',
  description: 'Execute Node.js / JavaScript code. Good for file processing, automation scripts, or web tooling.',
  category: 'Code',
  schema: {
    type: 'object',
    properties: {
      code: { type: 'string', description: 'JavaScript code to execute' },
    },
    required: ['code'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    context.onProgress('Executing Node.js code...');

    // Use configurable timeout from sandbox config
    const timeoutMs = sandboxConfigService.getResolved(context.sessionId).getTimeout('node');
    const timeoutSeconds = Math.floor(timeoutMs / 1000);

    try {
      const result = await invoke('execute_node', { code: input.code, timeout: timeoutSeconds });
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const ExecuteBashTool: Tool = {
  name: 'Code.executeBash',
  description: 'Execute arbitrary shell commands. You must specify the full path to executables. For interactive commands, this will hang - kill it if needed. Only non-interactive tools are supported.',
  category: 'Code',
  schema: {
    type: 'object',
    properties: {
      command: { type: 'string', description: 'Shell command to execute' },
    },
    required: ['command'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    context.onProgress(`Running: ${input.command}`);

    // Use configurable timeout from sandbox config
    const timeoutMs = sandboxConfigService.getResolved(context.sessionId).getTimeout('bash');
    const timeoutSeconds = Math.floor(timeoutMs / 1000);

    try {
      const result = await invoke('execute_command', { command: input.command, timeout: timeoutSeconds });
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};
