


export type WorkflowTriggerType = 'manual' | 'schedule' | 'file_watch' | 'webhook';

export interface WorkflowTrigger {
  type: WorkflowTriggerType;
  config?: any; // e.g. { cron: '*/5 * * * *' } or { path: '/tmp', glob: '*.txt' } or { url: '/hooks/myhook' }
}

export type StepType = 'UserMessage' | 'AgentAction' | 'ToolCall' | 'Condition' | 'Loop' | 'Parallel' | 'SubWorkflow';

export interface WorkflowStep {
  id: string;
  type: StepType;
  label: string;
  config: any;
  next?: string; // id of the next step
  branches?: Record<string, string>; // for Condition steps
}

export interface WorkflowVariable {
  name: string;
  type: string;
  defaultValue?: any;
}

export interface WorkflowDefinition {
  id: string;
  name: string;
  description: string;
  trigger: WorkflowTrigger;
  steps: WorkflowStep[];
  variables: WorkflowVariable[];
}

