


import { Tool, ToolCategory, ToolContext, ToolResult } from '../types';

export class WriteBlackboardTool implements Tool {
  name = 'write_blackboard';
  description = 'Writes a value to the shared blackboard for other agents to read. Use this to share findings, state, or synthesized data with the orchestrator or other sub-agents.';
  category: ToolCategory = 'System';
  isDestructive = false;
  requiresConfirmation = false;
  schema = {
    type: 'object',
    properties: {
      key: { type: 'string', description: 'The unique key for the data' },
      value: { type: 'string', description: 'The data to share (can be JSON stringified)' }
    },
    required: ['key', 'value']
  };

  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    if (!context.blackboard) {
      return { success: false, output: null, error: 'Blackboard not available in this context', duration_ms: 0 };
    }

    // In a real system, we'd determine the agent name. For now we use generic string
    context.blackboard.set(input.key, input.value, 'SubAgent');

    return {
      success: true,
      output: `Successfully wrote to blackboard at key '${input.key}'`,
      duration_ms: 0
    };
  }
}

export class ReadBlackboardTool implements Tool {
  name = 'read_blackboard';
  description = 'Reads a value from the shared blackboard. Use this to receive data from other agents.';
  category: ToolCategory = 'System';
  isDestructive = false;
  requiresConfirmation = false;
  schema = {
    type: 'object',
    properties: {
      key: { type: 'string', description: 'The unique key for the data' }
    },
    required: ['key']
  };

  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    if (!context.blackboard) {
      return { success: false, output: null, error: 'Blackboard not available in this context', duration_ms: 0 };
    }

    if (input.key === '*') {
       return {
         success: true,
         output: JSON.stringify(context.blackboard.getAll()),
         duration_ms: 0
       };
    }

    const value = context.blackboard.get(input.key);

    return {
      success: true,
      output: value !== undefined ? value : `Key '${input.key}' not found on blackboard`,
      duration_ms: 0
    };
  }
}

