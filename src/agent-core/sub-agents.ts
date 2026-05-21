/**
 * SubAgentTemplateRegistry with Dynamic Template Loading
 * Task 5: Configurable Sub-Agent Template Registry
 */

import { subAgentRegistry, ResolvedSubAgentTemplate } from '../subagents/SubAgentTemplateRegistry';
export type { ResolvedSubAgentTemplate as SubAgentTemplate } from '../subagents/SubAgentTemplateRegistry';

// Re-export the registry methods for backward compatibility
export class SubAgentRegistryFacade {
  private templates: Map<string, ResolvedSubAgentTemplate> = new Map();

  constructor() {
    this.refresh();
  }

  private refresh() {
    this.templates.clear();
    for (const template of subAgentRegistry.getAllTemplates()) {
      this.templates.set(template.name, template);
    }
  }

  register(template: ResolvedSubAgentTemplate) {
    // User templates are managed by SubAgentTemplateRegistry
    this.templates.set(template.name, template);
  }

  get(name: string): ResolvedSubAgentTemplate | undefined {
    // Try cache first, then refresh from registry
    return this.templates.get(name) || subAgentRegistry.getTemplateByName(name);
  }

  getAll(): ResolvedSubAgentTemplate[] {
    this.refresh();
    return Array.from(this.templates.values());
  }
}

export const globalSubAgentRegistry = new SubAgentRegistryFacade();
