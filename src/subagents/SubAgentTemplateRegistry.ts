/**
 * SubAgentTemplateRegistry - Configurable Sub-Agent Template Registry
 * Task 5: Configurable Sub-Agent Template Registry
 */

import { configManager } from '../config/ConfigManager';
import { SubAgentTemplateConfig } from '../config/types';

export interface ResolvedSubAgentTemplate {
  id: string;
  name: string;
  description: string;
  allowedTools: string[];
  deniedTools: string[];
  systemPrompt: string;
  maxIterations: number;
  timeout: number;
  modelOverride?: string;
  version: number;
}

export class SubAgentTemplateRegistry {
  private static instance: SubAgentTemplateRegistry;
  private userTemplates: Map<string, SubAgentTemplateConfig> = new Map();

  static getInstance(): SubAgentTemplateRegistry {
    if (!SubAgentTemplateRegistry.instance) {
      SubAgentTemplateRegistry.instance = new SubAgentTemplateRegistry();
    }
    return SubAgentTemplateRegistry.instance;
  }

  getAllTemplates(): ResolvedSubAgentTemplate[] {
    const builtIn = configManager.getSection('subAgents').templates.map((t) => this.resolve(t));
    const user = Array.from(this.userTemplates.values()).map((t) => this.resolve(t));
    return [...builtIn, ...user];
  }

  getTemplate(id: string): ResolvedSubAgentTemplate | undefined {
    const builtIn = configManager.getSection('subAgents').templates.find((t) => t.id === id);
    if (builtIn) return this.resolve(builtIn);
    const user = this.userTemplates.get(id);
    if (user) return this.resolve(user);
    return undefined;
  }

  getTemplateByName(name: string): ResolvedSubAgentTemplate | undefined {
    return this.getAllTemplates().find((t) => t.name === name);
  }

  createTemplate(template: Omit<SubAgentTemplateConfig, 'version'>): ResolvedSubAgentTemplate {
    const newTemplate: SubAgentTemplateConfig = {
      ...template,
      version: 1,
    };
    this.userTemplates.set(newTemplate.id, newTemplate);
    this.persist();
    return this.resolve(newTemplate);
  }

  updateTemplate(id: string, updates: Partial<SubAgentTemplateConfig>): ResolvedSubAgentTemplate | undefined {
    const existing = this.userTemplates.get(id);
    if (existing) {
      const updated = { ...existing, ...updates, version: existing.version + 1 };
      this.userTemplates.set(id, updated);
      this.persist();
      return this.resolve(updated);
    }
    // Check built-in and clone to user templates
    const builtIn = configManager.getSection('subAgents').templates.find((t) => t.id === id);
    if (builtIn) {
      const cloned: SubAgentTemplateConfig = { ...builtIn, ...updates, version: builtIn.version + 1 };
      this.userTemplates.set(id, cloned);
      this.persist();
      return this.resolve(cloned);
    }
    return undefined;
  }

  cloneTemplate(id: string, newId: string, newName: string): ResolvedSubAgentTemplate | undefined {
    const source = this.getTemplate(id);
    if (!source) return undefined;
    return this.createTemplate({
      id: newId,
      name: newName,
      description: source.description,
      allowedTools: [...source.allowedTools],
      deniedTools: [...source.deniedTools],
      systemPromptTemplate: source.systemPrompt,
      maxIterations: source.maxIterations,
      timeout: source.timeout,
      modelOverride: source.modelOverride,
    });
  }

  deleteTemplate(id: string): boolean {
    const deleted = this.userTemplates.delete(id);
    if (deleted) this.persist();
    return deleted;
  }

  private resolve(template: SubAgentTemplateConfig): ResolvedSubAgentTemplate {
    return {
      id: template.id,
      name: template.name,
      description: template.description,
      allowedTools: template.allowedTools,
      deniedTools: template.deniedTools || [],
      systemPrompt: this.interpolateSystemPrompt(template),
      maxIterations: template.maxIterations || 20,
      timeout: template.timeout || 120000,
      modelOverride: template.modelOverride,
      version: template.version,
    };
  }

  private interpolateSystemPrompt(template: SubAgentTemplateConfig): string {
    let prompt = template.systemPromptTemplate;
    prompt = prompt.replace(/\{\{name\}\}/g, template.name);
    prompt = prompt.replace(/\{\{description\}\}/g, template.description);
    prompt = prompt.replace(/\{\{date\}\}/g, new Date().toISOString());
    return prompt;
  }

  private persist(): void {
    try {
      const data = Array.from(this.userTemplates.values());
      localStorage.setItem('subagent-user-templates', JSON.stringify(data));
    } catch {
      // ignore
    }
  }
}

export const subAgentRegistry = SubAgentTemplateRegistry.getInstance();
