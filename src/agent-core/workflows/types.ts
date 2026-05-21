


export type ToolCategory = 'FileSystem' | 'Browser' | 'Code' | 'Knowledge' | 'System';

export interface Artifact {
  id: string;
  name: string;
  type: string;
  data: string | Uint8Array;
}

export interface ToolResult {
  success: boolean;
  output: unknown;
  artifacts?: Artifact[];
  error?: string;
  duration_ms: number;
}

export interface ToolContext {
  sessionId: string;
  workingDirectory: string;
  onProgress: (message: string) => void;
  signal: AbortSignal;
  blackboard?: any;
}

export interface Tool {
  name: string;
  description: string;
  category: ToolCategory;
  schema: Record<string, any>;
  execute(input: unknown, context: ToolContext): Promise<ToolResult>;
  requiresConfirmation: boolean;
  isDestructive: boolean;
}

export interface WorkflowVariable {
  name: string;
  defaultValue?: any;
}

export interface WorkflowStep {
  id: string;
  label: string;
  type: 'Action' | 'Condition' | 'Wait' | 'End';
  config?: any;
  next?: string;
  branches?: Record<string, string>;
}

export interface WorkflowDefinition {
  name: string;
  steps: WorkflowStep[];
  variables: WorkflowVariable[];
}

