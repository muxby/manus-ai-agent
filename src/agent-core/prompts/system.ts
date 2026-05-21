/**
 * System Prompt Builder with Dynamic Persona Configuration
 * Task 1: Generic Agent Identity & Persona Configuration System
 */

import { ModelConfig } from '../types';
import { Tool } from '../../tools/types';
import { MemoryRecord } from '../memory';
import { TaskGraph } from '../task-decomposer';
import { personaService } from '../../persona/PersonaService';
import { agentConfigService } from '../AgentConfigService';

export function buildSystemPrompt(
  tools: Tool[],
  memories: MemoryRecord[],
  taskGraph: TaskGraph | null,
  customInstructions: string = "",
  personaId?: string
): string {
  const date = new Date();
  const timeStr = date.toLocaleString();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const toolsList = tools.map(t => {
    return `- **${t.name}**: ${t.description}\n  Schema: ${JSON.stringify(t.schema)}`;
  }).join('\n');

  const reactFormat = agentConfigService.buildReactFormat();

  const memoriesSection = memories.length > 0
    ? '\n# Relevant Context (Long-term Memory)\n' + memories.map(m => `- ${m.content}`).join('\n')
    : '';

  const taskGraphSection = taskGraph
    ? (() => {
        const readyTasks = taskGraph.getReadyTasks();
        let section = '\n# Current Task Plan\n';
        if (readyTasks.length > 0) {
          section += 'You are currently working on these ready subtasks:\n';
          readyTasks.forEach(t => { section += ` - ${t.title}: ${t.description}\n`; });
        } else {
          section += 'Waiting on dependencies or plan complete.\n';
        }
        return section;
      })()
    : '';

  const customSection = customInstructions ? `\n# User Preferences\n${customInstructions}\n` : '';

  // Use persona service to build the system prompt dynamically
  const prompt = personaService.buildSystemPrompt(personaId, {
    currentDate: timeStr,
    timezone: tz,
    toolsList,
    reactFormat,
    memories: memoriesSection,
    taskGraph: taskGraphSection,
    customInstructions: customSection,
  });

  return prompt;
}
