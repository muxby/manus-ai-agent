/**
 * Agent with Configurable Parameters
 * Task 11: Uses AgentConfigService instead of hardcoded values
 */

import { ModelProvider } from './providers';
import { ToolRegistry, globalRegistry } from '../tools/registry';
import { ToolContext, ToolResult } from '../tools/types';
import { buildSystemPrompt } from './prompts/system';
import { WorkingMemory } from './memory/working';
import { VectorMemory } from './memory/vector';
import { AgentEvent } from './types';
import { agentConfigService } from './AgentConfigService';
import { sandboxConfigService } from '../sandbox/SandboxConfigService';

export interface ReActStep {
  thought: string;
  action?: string;
  actionInput?: any;
  finalAnswer?: string;
  observation?: string;
  error?: string;
}

export class Agent {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private provider: { chat: (...args: any[]) => any };
  private registry: ToolRegistry;
  private memory: WorkingMemory;
  private vectorMemory: VectorMemory | null;
  private onEvent: (event: AgentEvent) => void;
  private _abortCtrl: AbortController | null = null;
  private sessionId: string = '';

  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    provider: { chat: (...args: any[]) => any },
    registry: ToolRegistry = globalRegistry,
    vectorMemory: VectorMemory | null = null,
    onEvent: (event: AgentEvent) => void = () => {}
  ) {
    this.provider = provider;
    this.registry = registry;
    this.memory = new WorkingMemory();
    this.vectorMemory = vectorMemory;
    this.onEvent = onEvent;
  }

  /**
   * Run the ReAct loop.
   */
  async run(task: string, context: Partial<ToolContext> = {}): Promise<string> {
    this.sessionId = context.sessionId || `session_${Date.now()}`;
    const config = agentConfigService.getConfig(this.sessionId);
    const maxIterations = config.maxIterations;

    const externalSignal: AbortSignal | undefined = context.signal;
    const internalCtrl = new AbortController();
    const activeSignal: AbortSignal = externalSignal ?? internalCtrl.signal;

    // Use configurable working directory from sandbox config
    const toolContext: ToolContext = {
      sessionId: this.sessionId,
      workingDirectory: context.workingDirectory || sandboxConfigService.getWorkingDirectory(this.sessionId),
      onProgress: (msg) =>
        this.emit({ type: 'status_change', status: 'acting', message: msg }),
      signal: activeSignal,
    };

    this._abortCtrl = internalCtrl;

    this.emit({ type: 'status_change', status: 'thinking' });
    this.memory.add({ role: 'user', content: task });

    // Retrieve relevant memories
    let memories: any[] = [];
    if (this.vectorMemory) {
      try {
        memories = await this.vectorMemory.retrieve(task, 5);
      } catch {
        /* ignore */
      }
    }

    const systemPrompt = buildSystemPrompt(
      this.registry.getAll(),
      memories,
      null,
      '',
      undefined // personaId - could be passed from context
    );

    for (let iteration = 0; iteration < maxIterations; iteration++) {
      if (activeSignal.aborted) {
        this.emit({ type: 'error', message: 'Agent aborted by user' });
        this._abortCtrl = null;
        return 'Agent execution was aborted.';
      }

      this.emit({ type: 'status_change', status: 'thinking', iteration });

      const messages = this.memory.getMessages();
      const fullMessages = [
        { role: 'system' as const, content: systemPrompt },
        ...messages,
      ];

      let responseText = '';
      try {
        const stream = this.provider.chat(fullMessages);
        for await (const chunk of stream) {
          if (activeSignal.aborted) break;
          if (chunk.type === 'text' && chunk.text) {
            responseText += chunk.text;
            this.emit({ type: 'stream_text', text: chunk.text, iteration });
          }
        }
      } catch (e: any) {
        this.emit({ type: 'error', message: `LLM error: ${e.message}` });
        this._abortCtrl = null;
        return `Error: ${e.message}`;
      }

      if (activeSignal.aborted) {
        this.emit({ type: 'error', message: 'Agent aborted by user' });
        this._abortCtrl = null;
        return 'Agent execution was aborted.';
      }

      const step = this.parseResponse(responseText);

      if (step.finalAnswer) {
        this.emit({ type: 'thought', content: step.thought, iteration });
        this.emit({ type: 'final_answer', content: step.finalAnswer, iteration });
        this.memory.add({ role: 'assistant', content: step.finalAnswer });

        if (this.vectorMemory) {
          try {
            await this.vectorMemory.storeMemory(
              `Task: ${task}\nAnswer: ${step.finalAnswer}`,
              { sessionId: this.sessionId, timestamp: Date.now() }
            );
          } catch {
            /* ignore */
          }
        }

        this._abortCtrl = null;
        return step.finalAnswer;
      }

      if (step.action) {
        this.emit({ type: 'thought', content: step.thought, iteration });
        this.emit({
          type: 'tool_call',
          toolName: step.action,
          input: step.actionInput,
          iteration,
        });

        this.emit({ type: 'status_change', status: 'acting' });
        let result: ToolResult;
        try {
          result = await this.registry.execute(step.action, step.actionInput, toolContext);
        } catch (e: any) {
          result = { success: false, output: null, error: e.message, duration_ms: 0 };
        }

        const observation = result.success
          ? typeof result.output === 'string'
            ? result.output
            : JSON.stringify(result.output, null, 2)
          : `Error: ${result.error}`;

        this.emit({
          type: 'tool_result',
          toolName: step.action,
          output: observation,
          success: result.success,
          durationMs: result.duration_ms,
          iteration,
        });

        this.memory.add({
          role: 'assistant',
          content: `Thought: ${step.thought}\nAction: ${step.action}\nAction Input: ${JSON.stringify(step.actionInput)}`,
        });
        this.memory.add({ role: 'user', content: `Observation: ${observation}` });

        if (!result.success) {
          this.emit({
            type: 'self_correction',
            originalError: result.error || 'Unknown error',
            iteration,
          });
        }

        continue;
      }

      // Unparseable response — treat as thought
      this.emit({ type: 'thought', content: responseText, iteration });
      this.memory.add({ role: 'assistant', content: responseText });

      if (!responseText.includes('Action:') && responseText.length > 20) {
        this.emit({ type: 'final_answer', content: responseText, iteration });
        this._abortCtrl = null;
        return responseText;
      }
    }

    const fallback = `I've reached the maximum number of iterations (${maxIterations}) without completing the task. Here's what I've gathered so far:\n\n${this.memory.getSummary()}`;
    this.emit({ type: 'final_answer', content: fallback });
    this._abortCtrl = null;
    return fallback;
  }

  /** Signal the internal AbortController to cancel the running loop. */
  abort() {
    this._abortCtrl?.abort();
  }

  private parseResponse(text: string): ReActStep {
    const thoughtMatch = text.match(
      /Thought:\s*([\s\S]*?)(?=\n(?:Action|Final Answer):|$)/
    );
    const actionMatch = text.match(/Action:\s*(\S+)/);
    const actionInputMatch = text.match(
      /Action Input:\s*([\s\S]*?)(?=\n(?:Observation|Thought):|$)/
    );
    const finalAnswerMatch = text.match(/Final Answer:\s*([\s\S]*?)$/);

    const thought = thoughtMatch?.[1]?.trim() || '';

    if (finalAnswerMatch) {
      return { thought, finalAnswer: finalAnswerMatch[1].trim() };
    }

    if (actionMatch) {
      let actionInput: any = {};
      if (actionInputMatch) {
        try {
          actionInput = JSON.parse(actionInputMatch[1].trim());
        } catch {
          const raw = actionInputMatch[1].trim();
          if (raw.startsWith('{') || raw.startsWith('[')) {
            actionInput = JSON.parse(raw);
          } else {
            actionInput = { input: raw };
          }
        }
      }
      return { thought, action: actionMatch[1], actionInput };
    }

    return { thought: text.trim() };
  }

  private emit(event: AgentEvent) {
    this.onEvent(event);
  }

  getMemory(): WorkingMemory {
    return this.memory;
  }

  clearMemory() {
    this.memory.clear();
  }
}
