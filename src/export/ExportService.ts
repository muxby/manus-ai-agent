/**
 * ExportService - Configurable Export, Artifact & Session Management Formats
 * Task 15: Configurable Export, Artifact & Session Management Formats
 */

import { configManager } from '../config/ConfigManager';
import { ExportProviderConfig, StorageBackendConfig, SessionTemplateConfig } from '../config/types';

export interface ExportOptions {
  format: string;
  includeMetadata?: boolean;
  includeToolCalls?: boolean;
}

export interface ExportResult {
  success: boolean;
  data?: string | Blob;
  fileName?: string;
  mimeType?: string;
  error?: string;
}

export interface SessionData {
  id: string;
  title: string;
  messages: Array<{ role: string; content: string }>;
  toolCalls: Array<{ tool: string; input: any; output: any }>;
  metadata: Record<string, unknown>;
  createdAt: number;
}

class MarkdownExportProvider {
  async export(session: SessionData): Promise<ExportResult> {
    let md = `# ${session.title}\n\n`;
    md += `*Session ID: ${session.id}*\n`;
    md += `*Created: ${new Date(session.createdAt).toISOString()}*\n\n`;
    md += `---\n\n`;

    for (const msg of session.messages) {
      md += `## ${msg.role.toUpperCase()}\n\n${msg.content}\n\n`;
    }

    if (session.toolCalls.length > 0) {
      md += `## Tool Calls\n\n`;
      for (const tc of session.toolCalls) {
        md += `- **${tc.tool}**: \`${JSON.stringify(tc.input)}\` → ${JSON.stringify(tc.output).slice(0, 200)}\n`;
      }
    }

    return {
      success: true,
      data: md,
      fileName: `${session.title.replace(/\s+/g, '_')}.md`,
      mimeType: 'text/markdown',
    };
  }
}

class JSONExportProvider {
  async export(session: SessionData): Promise<ExportResult> {
    return {
      success: true,
      data: JSON.stringify(session, null, 2),
      fileName: `${session.title.replace(/\s+/g, '_')}.json`,
      mimeType: 'application/json',
    };
  }
}

class HTMLExportProvider {
  async export(session: SessionData): Promise<ExportResult> {
    let html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${session.title}</title><style>body{font-family:sans-serif;max-width:800px;margin:0 auto;padding:20px;}</style></head><body>`;
    html += `<h1>${session.title}</h1>`;
    for (const msg of session.messages) {
      html += `<h3>${msg.role.toUpperCase()}</h3><p>${msg.content.replace(/\n/g, '<br>')}</p>`;
    }
    html += `</body></html>`;

    return {
      success: true,
      data: html,
      fileName: `${session.title.replace(/\s+/g, '_')}.html`,
      mimeType: 'text/html',
    };
  }
}

export class ExportService {
  private static instance: ExportService;
  private providers: Map<string, ExportProviderConfig> = new Map();

  static getInstance(): ExportService {
    if (!ExportService.instance) {
      ExportService.instance = new ExportService();
    }
    return ExportService.instance;
  }

  private constructor() {
    for (const provider of configManager.getSection('export').providers) {
      this.providers.set(provider.id, provider);
    }
  }

  getSupportedFormats(): Array<{ id: string; name: string }> {
    return Array.from(this.providers.values())
      .filter((p) => p.enabled)
      .map((p) => ({ id: p.id, name: p.name }));
  }

  async export(session: SessionData, options: ExportOptions): Promise<ExportResult> {
    const providerConfig = this.providers.get(options.format);
    if (!providerConfig || !providerConfig.enabled) {
      return { success: false, error: `Export format "${options.format}" is not available` };
    }

    const provider = this.createProvider(providerConfig);
    if (!provider) {
      return { success: false, error: `Export provider for "${options.format}" not implemented` };
    }

    return provider.export(session);
  }

  private createProvider(config: ExportProviderConfig) {
    switch (config.type) {
      case 'markdown':
        return new MarkdownExportProvider();
      case 'json':
        return new JSONExportProvider();
      case 'html':
        return new HTMLExportProvider();
      default:
        return null;
    }
  }

  getStorageBackend(): StorageBackendConfig {
    return configManager.getSection('export').storageBackend;
  }

  getRetentionDays(): number {
    return configManager.getSection('export').retentionDays;
  }
}

export const exportService = ExportService.getInstance();
