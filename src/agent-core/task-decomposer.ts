/**
 * Task Decomposer with Configurable Parameters
 * Task 11: Uses AgentConfigService for threshold and prompt template
 */

import { agentConfigService } from './AgentConfigService';

export interface SubTask {
  id: string;
  title: string;
  description: string;
  dependsOn: string[];
  estimatedSteps: number;
}

export class TaskGraph {
  public tasks: Map<string, SubTask> = new Map();
  public completed: Set<string> = new Set();
  public failed: Set<string> = new Set();

  constructor(tasks: SubTask[]) {
    for (const t of tasks) {
      this.tasks.set(t.id, t);
    }
  }

  getReadyTasks(): SubTask[] {
    const ready: SubTask[] = [];
    for (const [id, task] of this.tasks.entries()) {
      if (this.completed.has(id) || this.failed.has(id)) continue;

      const isReady = task.dependsOn.every(dep => this.completed.has(dep));
      if (isReady) ready.push(task);
    }
    return ready;
  }

  markComplete(id: string) {
    this.completed.add(id);
  }

  markFailed(id: string) {
    this.failed.add(id);
  }

  toMermaid(): string {
    let graph = 'graph TD\n';
    for (const task of this.tasks.values()) {
      let stateStyle = '';
      if (this.completed.has(task.id)) stateStyle = 'style ' + task.id + ' fill:#0D9488,stroke:#fff,stroke-width:2px,color:#fff\n';
      else if (this.failed.has(task.id)) stateStyle = 'style ' + task.id + ' fill:#ef4444,stroke:#fff,stroke-width:2px,color:#fff\n';
      else stateStyle = 'style ' + task.id + ' fill:#7C3AED,stroke:#fff,stroke-width:2px,color:#fff\n';

      graph += '  ' + task.id + '["' + task.title + '"]\n';
      graph += stateStyle;

      for (const dep of task.dependsOn) {
        graph += '  ' + dep + ' --> ' + task.id + '\n';
      }
    }
    return graph;
  }
}

export async function decomposeTask(userMessage: string, provider: any, sessionId?: string): Promise<TaskGraph | null> {
  // Use configurable task decomposition check
  if (!agentConfigService.shouldDecomposeTask(userMessage, sessionId)) {
    return null;
  }

  const threshold = agentConfigService.getTaskDecompositionThreshold(sessionId);
  const isComplex = userMessage.length > threshold || /then|after|also|and then|first.*then/i.test(userMessage);

  if (!isComplex) return null;

  const prompt = "Break the following complex task into a Directed Acyclic Graph (DAG) of subtasks.\n" +
  "Return ONLY valid JSON in this exact format:\n" +
  '{ "tasks": [{ "id": "t1", "title": "...", "description": "...", "dependsOn": [], "estimatedSteps": 1 }] }\n\n' +
  'Task: "' + userMessage + '"';

  let responseText = "";
  try {
    const stream = provider.chat([{ role: 'user', content: prompt }]);
    for await (const chunk of stream) {
      responseText += chunk.text;
    }

    const match = responseText.match(/\{[\s\S]*\}/);
    if (match) {
      const parsed = JSON.parse(match[0]);
      return new TaskGraph(parsed.tasks);
    }
  } catch (err) {
    console.error("Task decomposition failed", err);
  }

  return null;
}
