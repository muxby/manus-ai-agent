/**
 * OrchestratorAgent with Configurable Parameters
 * Task 5 & Task 11: Uses SubAgentTemplateRegistry and AgentConfigService
 */

import { Agent } from './agent';
import { ModelConfig, AgentEvent, OrchestratorEventType } from './types';
import { Tool } from '../tools/types';
import { WorkingMemory } from './memory/working';
import { VectorMemory } from './memory/vector';
import { ProviderFactory } from './os';
import { subAgentRegistry } from '../subagents/SubAgentTemplateRegistry';
import { Blackboard } from './blackboard';
import { BreakpointManager } from './breakpoints';
import { agentConfigService } from './AgentConfigService';

export class OrchestratorAgent {
  private sessionId: string;
  private provider: any;
  private tools: Tool[];
  private onEvent: (event: AgentEvent) => void;
  private blackboard: Blackboard;
  private breakpointManager: BreakpointManager;
  private subAgentsRun: Map<string, Agent> = new Map();
  private iterationCount = 0;

  constructor(
    sessionId: string,
    private modelConfig: ModelConfig,
    tools: Tool[],
    private overrideMemory: { working: WorkingMemory; vector: VectorMemory },
    onEvent: (event: AgentEvent) => void
  ) {
    this.sessionId = sessionId;
    this.provider = ProviderFactory.create(modelConfig);
    this.tools = tools;
    this.onEvent = onEvent;
    this.blackboard = new Blackboard();
    this.breakpointManager = new BreakpointManager((req: any) => {
      this.emitOrch('breakpoint_hit', undefined, undefined, { request: req });
    });
  }

  cancel() {
    this.subAgentsRun.clear();
  }

  async *run(userTask: string): AsyncGenerator<AgentEvent> {
    yield this.emit({ type: 'status_change', status: 'thinking' });
    this.overrideMemory.working.add({ role: 'user', content: userTask });

    // Use configurable orchestrator prompt template
    const prompt = agentConfigService.buildOrchestratorPrompt({
      task: userTask,
      subAgents: subAgentRegistry.getAllTemplates().map((a) => ({ name: a.name, description: a.description })),
      sessionId: this.sessionId,
    });

    this.overrideMemory.working.add({ role: 'system', content: prompt });

    // Use configurable max iterations
    const maxIterations = agentConfigService.getOrchestratorMaxIterations(this.sessionId);
    let iterations = 0;
    while (iterations < maxIterations) {
      iterations++;

      let responseText = "";
      try {
        const stream = this.provider.chat(this.overrideMemory.working.getMessages());
        for await (const chunk of stream) {
          if (chunk.type === 'text') {
            responseText += chunk.text;
          }
        }
      } catch (err: any) {
        yield this.emit({ type: 'error', message: err.message });
        break;
      }
      this.overrideMemory.working.add({ role: 'assistant', content: responseText });

      yield this.emit({ type: 'thought', content: responseText });

      const synthesisMatch = responseText.match(/Final Synthesis:\s*([\s\S]*)$/i);
      if (synthesisMatch) {
        yield this.emitOrch('synthesis_started', undefined, 'Synthesis');
        yield this.emit({ type: 'final_answer', content: synthesisMatch[1] });
        yield this.emitOrch('synthesis_complete');
        yield this.emit({ type: 'status_change', status: 'completed' });
        break;
      }

      const taskMatches = [...responseText.matchAll(/Subtask:\s*([^\n]+)\s*Agent:\s*([^\n]+)/gi)];

      if (taskMatches.length > 0) {
        for (const match of taskMatches) {
          const subtask = match[1].trim();
          const agentName = match[2].trim();

          yield this.emitOrch('task_delegated', agentName, subtask);

          // Use SubAgentTemplateRegistry instead of globalSubAgentRegistry
          const template = subAgentRegistry.getTemplateByName(agentName);
          if (!template) {
            this.overrideMemory.working.add({ role: 'system', content: `Error: Sub-agent ${agentName} not found.` });
            continue;
          }

          yield this.emitOrch('sub_agent_spawned', agentName, subtask);

          // Filter tools based on template allowlist/denylist
          const subAgentTools = this.tools.filter((t) => {
            const allowed = template.allowedTools.includes(t.name) || template.allowedTools.includes('*');
            const denied = template.deniedTools.includes(t.name);
            return allowed && !denied;
          });

          const subWorkingMemory = new WorkingMemory(128000);
          subWorkingMemory.add({ role: 'system', content: template.systemPrompt });

          const subAgent = new Agent(
            this.provider,
            { getAll: () => subAgentTools } as any,
            this.overrideMemory.vector,
            (event: AgentEvent) => this.onEvent(event)
          );

          // Apply per-session config if model override is specified
          if (template.modelOverride) {
            // Could set model override here
          }

          this.subAgentsRun.set(agentName, subAgent);

          try {
            const result = await subAgent.run(subtask);
            this.overrideMemory.working.add({ role: 'system', content: `Result from ${agentName}: ${result}` });
            yield this.emitOrch('sub_agent_completed', agentName, subtask, { result });
          } catch (e: any) {
            yield this.emitOrch('sub_agent_failed', agentName, subtask, { error: e.message });
          }
        }
      } else {
        this.overrideMemory.working.add({ role: 'system', content: "Observation: Format error. Did not provide Final Synthesis or Subtasks." });
      }
    }
  }

  private emit(eventData: Partial<AgentEvent>): AgentEvent {
    this.iterationCount++;
    return { ...eventData, timestamp: Date.now(), iteration: this.iterationCount } as AgentEvent;
  }

  private emitOrch(type: OrchestratorEventType, agentId?: string, task?: string, data?: unknown): AgentEvent {
    this.iterationCount++;
    const ev: AgentEvent = {
      type: 'orchestrator_event',
      eventType: type,
      agentId,
      task,
      data,
      timestamp: Date.now(),
      iteration: this.iterationCount
    };
    this.onEvent(ev);
    return ev;
  }
}
