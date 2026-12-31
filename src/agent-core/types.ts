
export type ToolCategory = 'FileSystem' | 'Browser' | 'Code' | 'Knowledge' | 'System';

export type AgentStatus = 'idle' | 'thinking' | 'acting' | 'waiting' | 'failed' | 'completed';

export type OrchestratorEventType =
  | 'sub_agent_spawned'
  | 'task_delegated'
  | 'sub_agent_completed'
  | 'sub_agent_failed'
  | 'synthesis_started'
  | 'synthesis_complete'
  | 'breakpoint_hit';

export type AgentEvent =
  | { type: 'status_change'; status: string; message?: string; historyContextNotice?: true; timestamp?: number; iteration?: number }
  | { type: 'thought'; content: string; timestamp?: number; iteration?: number }
  | { type: 'tool_call'; toolName: string; input: any; timestamp?: number; iteration?: number }
  | { type: 'tool_result'; toolName: string; output: string; success: boolean; durationMs: number; timestamp?: number; iteration?: number }
  | { type: 'final_answer'; content: string; timestamp?: number; iteration?: number; taskId?: string; conversationScope?: string; digestSource?: 'ordinary-chat/v1'; privateNoteTask?: true; privateFileTask?: true; htmlVerbatimReport?: true; textVerbatimReport?: true; answerSource?: 'verified-note-lookup' | 'approved-local-utility-result' }
  | { type: 'error'; message: string; code?: 'permission_denied'; recoverable?: boolean; timestamp?: number; iteration?: number }
  | { type: 'stream_text'; text: string; timestamp?: number; iteration?: number }
  | { type: 'self_correction'; originalError: string; timestamp?: number; iteration?: number }
  | { type: 'token_usage'; prompt?: number; completion?: number; total?: number; usageSource?: 'provider-reported'; usageAttempt?: number; usageSequence?: number; timestamp?: number; iteration?: number }
  | { type: 'breakpoint_hit'; actionDescription?: string; breakpointType?: string; context?: unknown; id?: string; timestamp?: number; iteration?: number }
  | { type: 'orchestrator_event'; eventType: OrchestratorEventType; agentId?: string; task?: string; data?: unknown; timestamp?: number; iteration?: number }
  | { type: 'task_decomposed'; mermaid: string; timestamp?: number; iteration?: number };

export interface AgentState {
  status: AgentStatus;
  currentThought?: string;
  currentToolCall?: string;
  lastAnswer?: string;
}

export interface ModelConfig {
  provider: 'openai' | 'anthropic' | 'ollama' | 'google';
  model: string;
  apiKey?: string;
  baseUrl?: string;
  maxTokens?: number;
  temperature?: number;
}

export interface Message {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  name?: string;
}

export interface ProviderTokenUsage {
  prompt: number;
  completion: number;
  total: number;
  source: 'provider-reported';
}

export interface StreamChunk {
  type: 'text' | 'usage' | 'error' | 'done';
  text?: string;
  usage?: ProviderTokenUsage;
  error?: string;
}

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
  errorCode?: 'permission_denied';
  duration_ms: number;
}

export interface WorkspaceDestination {
  readonly provider: string;
  readonly model: string;
  readonly endpoint: string;
}

export interface ToolContext {
  selectedMcpRun?: import('./agentSelectedMcp').SelectedMcpRun;
  agentWorkflowRun?: import('./agentWorkflowPreset').AgentWorkflowRun;
  agentWorkflowStep?: import('./agentWorkflowPreset').AgentWorkflowStepScope;
  sessionId: string;
  runId?: string;
  attachmentTaskId?: string;
  memoryNoteTaskId?: string;
  memoryNoteLookup?: true;
  attachmentDestination?: () => string | undefined;
  workspaceDestination?: () => WorkspaceDestination | undefined;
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

export interface ManusPluginAPI {
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  executeCommand(cmd: string): Promise<string>;
  searchWeb(query: string): Promise<any[]>;
  fetchUrl(url: string): Promise<string>;
  log(level: string, message: string): void;
}

export type Role = 'system' | 'user' | 'assistant' | 'tool';
