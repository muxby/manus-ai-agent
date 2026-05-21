


export type StepStatus = 'pending' | 'running' | 'completed' | 'failed';

export interface AgentSkill {
  id: string;
  name: string;
  description: string;
  icon: string;
  systemPrompt: string;
}

export interface AgentStep {
  id: string;
  title: string;
  description: string;
  status: StepStatus;
  type: 'search' | 'analyze' | 'generate' | 'code' | 'thought';
  output?: string;
  timestamp: number;
}

export interface AgentMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  steps?: AgentStep[];
}

export interface AgentContext {
  goal: string;
  status: 'idle' | 'busy' | 'finished' | 'error';
  messages: AgentMessage[];
  currentSteps: AgentStep[];
}

