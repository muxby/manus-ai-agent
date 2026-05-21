export interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: number;
  toolCalls?: ToolCall[];
  metrics?: MessageMetrics;
}

export interface ToolCall {
  id: string;
  toolName: string;
  input: any;
  output?: any;
  status: 'pending' | 'running' | 'completed' | 'failed';
  requiresApproval?: boolean;
  approved?: boolean;
  durationMs?: number;
}

export interface Artifact {
  id: string;
  type: 'file' | 'image' | 'code' | 'document' | 'data';
  title: string;
  content?: string;
  filePath?: string;
  language?: string;
  createdAt: number;
  sessionId: string;
}

export interface MessageMetrics {
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  modelName: string;
}

export interface Session {
  id: string;
  title: string;
  messages: Message[];
  status: 'idle' | 'running' | 'error' | 'completed';
  createdAt: number;
  updatedAt: number;
  modelId?: string;
  totalTokens?: number;
  metadata?: Record<string, unknown>;
  parentId?: string;
  artifacts?: Artifact[];
}

export interface SessionUpdate {
  id: string;
  title?: string;
  status?: Session['status'];
  messages?: Message[];
  metadata?: Record<string, unknown>;
}

export interface ToolCallUpdate {
  id: string;
  status?: ToolCall['status'];
  output?: any;
  error?: string;
}

export interface ModelConfig {
  provider: string;
  model: string;
  maxTokens: number;
  temperature: number;
  baseUrl?: string;
  apiKey?: string;
}

export interface AgentStep {
  id: string;
  title: string;
  description: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  type: 'thought' | 'action' | 'tool' | 'search' | 'code' | 'browse' | 'final';
  toolCall?: ToolCall;
  output?: string;
  timestamp: number;
}

export interface AgentSkill {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  icon?: string;
}

export interface AgentEvent {
  type: string;
  status?: string;
  message?: string;
  content?: string;
  toolName?: string;
  input?: any;
  output?: any;
  success?: boolean;
  durationMs?: number;
  error?: string;
  timestamp: number;
  iteration?: number;
  eventType?: string;
  agentId?: string;
  task?: string;
  data?: any;
  text?: string;
  correctionNeeded?: boolean;
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  permissions: string[];
  tools: string[];
  hooks: string[];
  entryPoint: string;
}

export interface Notification {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message: string;
  timestamp: number;
  read: boolean;
  action?: { label: string; handler: () => void };
}

export interface UIElement {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  confidence: number;
}

export type Theme = 'dark' | 'light' | 'system';

export interface ThemeColors {
  primary: string;
  secondary: string;
  accent: string;
  background: string;
  surface: string;
  surfaceElevated: string;
  text: string;
  textSecondary: string;
  textTertiary: string;
  border: string;
  error: string;
  success: string;
  warning: string;
  info: string;
}
