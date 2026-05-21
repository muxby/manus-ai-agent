/**
 * SessionTemplateService - Session Template Management
 * Task 15: Session Template Service
 */

import { configManager } from '../config/ConfigManager';
import { SessionTemplateConfig } from '../config/types';

export class SessionTemplateService {
  private static instance: SessionTemplateService;
  private userTemplates: Map<string, SessionTemplateConfig> = new Map();

  static getInstance(): SessionTemplateService {
    if (!SessionTemplateService.instance) {
      SessionTemplateService.instance = new SessionTemplateService();
    }
    return SessionTemplateService.instance;
  }

  getAllTemplates(): SessionTemplateConfig[] {
    const builtIn = configManager.getSection('sessions').templates;
    const user = Array.from(this.userTemplates.values());
    return [...builtIn, ...user];
  }

  getTemplate(id: string): SessionTemplateConfig | undefined {
    return this.getAllTemplates().find((t) => t.id === id);
  }

  createTemplate(template: SessionTemplateConfig): void {
    this.userTemplates.set(template.id, template);
    this.persist();
  }

  deleteTemplate(id: string): boolean {
    const deleted = this.userTemplates.delete(id);
    if (deleted) this.persist();
    return deleted;
  }

  importTemplate(template: SessionTemplateConfig): void {
    this.userTemplates.set(template.id, template);
    this.persist();
  }

  exportTemplate(id: string): string | undefined {
    const template = this.getTemplate(id);
    if (!template) return undefined;
    return JSON.stringify(template, null, 2);
  }

  private persist(): void {
    try {
      localStorage.setItem('session-user-templates', JSON.stringify(Array.from(this.userTemplates.values())));
    } catch {
      // ignore
    }
  }
}

export const sessionTemplateService = SessionTemplateService.getInstance();
