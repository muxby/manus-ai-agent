/**
 * AgentConfigService - Configurable ReAct Loop, Orchestrator & Task Decomposition Parameters
 * Task 11: Configurable ReAct Loop, Orchestrator & Task Decomposition Parameters
 */

import { configManager } from '../config/ConfigManager';
import { AgentLoopConfig } from '../config/types';
import { Tool } from '../tools/types';
import { MemoryRecord } from './memory';
import { TaskGraph } from './task-decomposer';

export interface SystemPromptContext {
  tools: Tool[];
  memories: MemoryRecord[];
  taskGraph: TaskGraph | null;
  customInstructions: string;
  personaId?: string;
}

export class AgentConfigService {
  private static instance: AgentConfigService;
  private sessionOverrides: Map<string, Partial<AgentLoopConfig>> = new Map();

  static getInstance(): AgentConfigService {
    if (!AgentConfigService.instance) {
      AgentConfigService.instance = new AgentConfigService();
    }
    return AgentConfigService.instance;
  }

  getConfig(sessionId?: string): AgentLoopConfig {
    const base = configManager.getSection('agent');
    const override = sessionId ? this.sessionOverrides.get(sessionId) : undefined;
    return {
      ...base,
      ...override,
    };
  }

  setSessionOverride(sessionId: string, override: Partial<AgentLoopConfig>): void {
    this.sessionOverrides.set(sessionId, override);
  }

  clearSessionOverride(sessionId: string): void {
    this.sessionOverrides.delete(sessionId);
  }

  getMaxIterations(sessionId?: string): number {
    return this.getConfig(sessionId).maxIterations;
  }

  getOrchestratorMaxIterations(sessionId?: string): number {
    return this.getConfig(sessionId).orchestratorMaxIterations;
  }

  isTaskDecompositionEnabled(sessionId?: string): boolean {
    return this.getConfig(sessionId).enableTaskDecomposition;
  }

  getTaskDecompositionThreshold(sessionId?: string): number {
    return this.getConfig(sessionId).taskDecompositionThreshold;
  }

  isSelfCorrectionEnabled(sessionId?: string): boolean {
    return this.getConfig(sessionId).enableSelfCorrection;
  }

  buildReactFormat(sessionId?: string): string {
    return this.getConfig(sessionId).reactFormatTemplate;
  }

  buildOrchestratorPrompt(context: {
    task: string;
    subAgents: Array<{ name: string; description: string }>;
    sessionId?: string;
  }): string {
    const config = this.getConfig(context.sessionId);
    let prompt = config.orchestratorPromptTemplate;
    prompt = prompt.replace(/\{\{task\}\}/g, context.task);
    prompt = prompt.replace(
      /\{\{subAgents\}\}/g,
      context.subAgents.map((a) => `${a.name}: ${a.description}`).join('\n')
    );
    return prompt;
  }

  buildSelfCorrectionPrompt(context: {
    goal: string;
    toolName: string;
    toolInput: any;
    toolOutput: any;
    sessionId?: string;
  }): string {
    const config = this.getConfig(context.sessionId);
    let prompt = config.selfCorrectionPromptTemplate;
    prompt = prompt.replace(/\{\{goal\}\}/g, context.goal);
    prompt = prompt.replace(/\{\{toolName\}\}/g, context.toolName);
    prompt = prompt.replace(/\{\{toolInput\}\}/g, JSON.stringify(context.toolInput).substring(0, 500));
    prompt = prompt.replace(/\{\{toolOutput\}\}/g, JSON.stringify(context.toolOutput).substring(0, 1000));
    return prompt;
  }

  shouldDecomposeTask(userMessage: string, sessionId?: string): boolean {
    const config = this.getConfig(sessionId);
    const isComplex =
      userMessage.length > config.taskDecompositionThreshold ||
      /then|after|also|and then|first.*then/i.test(userMessage);
    return config.enableTaskDecomposition && isComplex;
  }
}

export const agentConfigService = AgentConfigService.getInstance();
