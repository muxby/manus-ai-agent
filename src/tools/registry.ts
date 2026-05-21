/**
 * ToolRegistry with Pluggable Tool Discovery
 * Task 6: Uses ToolDiscoveryService for dynamic tool management
 */

import { Tool, ToolCategory, ToolContext, ToolResult } from './types';
import { WriteBlackboardTool, ReadBlackboardTool } from './system/blackboard';
import {
  ReadFileTool, WriteFileTool, ListDirectoryTool, SearchFilesTool,
  CreateZipTool, ExtractZipTool, CopyItemsTool, MoveItemsTool,
  DeleteItemsTool, GetFileInfoTool, GetDirectorySizeTool, BatchRenameTool,
  CaptureScreenshotTool, DownloadFileTool, GetSystemMemoryTool,
  GetRunningProcessesTool, GetDiskUsageTool, GetSystemUptimeTool,
  GetSystemInfoTool, KillProcessTool
} from './filesystem';
import { ExecutePythonTool, ExecuteNodeTool, ExecuteBashTool } from './code';
import { WebSearchTool, FetchDocumentTool, KnowledgeSearchTool } from './knowledge';
import { RegexMatchTool, GeneratePasswordTool, GenerateUuidTool, PrettyJsonTool, ValidateJsonTool, Base64EncodeTool, Base64DecodeTool, TextHashTool, TextDiffTool, WordCountTool, SlugifyTool, TextTruncateTool, DetectLanguageTool, HtmlToTextTool, NumberBaseConvertTool, CronNextFireTool, ColorConvertTool, UrlParseTool, UrlShortenTool, FileHashTool, ReadFileLinesTool, JsonSchemaValidateTool, GenerateRandomIntTool, GenerateRandomFloatTool } from './utilities';
import { toolDiscovery } from './ToolDiscoveryService';
import { permissionManager } from '../agent-core/security/permissions';
import { auditService } from '../agent-core/security/audit';

export class PermissionDeniedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermissionDeniedError';
  }
}

async function hashObject(obj: unknown): Promise<string> {
  const str = JSON.stringify(obj) || '';
  const encoder = new TextEncoder();
  const data = encoder.encode(str);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

export class ToolRegistry {
  private tools: Map<string, Tool> = new Map();

  constructor() {
    // System tools
    this.register(new WriteBlackboardTool());
    this.register(new ReadBlackboardTool());

    // Filesystem tools
    this.register(ReadFileTool);
    this.register(WriteFileTool);
    this.register(ListDirectoryTool);
    this.register(SearchFilesTool);
    this.register(CreateZipTool);
    this.register(ExtractZipTool);
    this.register(CopyItemsTool);
    this.register(MoveItemsTool);
    this.register(DeleteItemsTool);
    this.register(GetFileInfoTool);
    this.register(GetDirectorySizeTool);
    this.register(BatchRenameTool);
    this.register(CaptureScreenshotTool);
    this.register(DownloadFileTool);
    this.register(GetSystemMemoryTool);
    this.register(GetRunningProcessesTool);
    this.register(GetDiskUsageTool);
    this.register(GetSystemUptimeTool);
    this.register(GetSystemInfoTool);
    this.register(KillProcessTool);

    // Code execution tools
    this.register(ExecutePythonTool);
    this.register(ExecuteNodeTool);
    this.register(ExecuteBashTool);

    // Knowledge tools
    this.register(WebSearchTool);
    this.register(FetchDocumentTool);
    this.register(KnowledgeSearchTool);

    // Utility tools
    this.register(RegexMatchTool);
    this.register(GeneratePasswordTool);
    this.register(GenerateUuidTool);
    this.register(PrettyJsonTool);
    this.register(ValidateJsonTool);
    this.register(Base64EncodeTool);
    this.register(Base64DecodeTool);
    this.register(TextHashTool);
    this.register(TextDiffTool);
    this.register(WordCountTool);
    this.register(SlugifyTool);
    this.register(TextTruncateTool);
    this.register(DetectLanguageTool);
    this.register(HtmlToTextTool);
    this.register(NumberBaseConvertTool);
    this.register(CronNextFireTool);
    this.register(ColorConvertTool);
    this.register(UrlParseTool);
    this.register(UrlShortenTool);
    this.register(FileHashTool);
    this.register(ReadFileLinesTool);
    this.register(JsonSchemaValidateTool);
    this.register(GenerateRandomIntTool);
    this.register(GenerateRandomFloatTool);

    // Register builtins with ToolDiscoveryService
    for (const tool of this.tools.values()) {
      toolDiscovery.registerBuiltin(tool);
    }

    // Scan for dynamically discovered tools
    toolDiscovery.scanForTools();
  }

  register(tool: Tool) {
    this.tools.set(tool.name, tool);
    toolDiscovery.registerBuiltin(tool);
  }

  getByName(name: string): Tool | undefined {
    // Check local registry first
    const local = this.tools.get(name);
    if (local) return local;

    // Fall back to tool discovery service for dynamically loaded tools
    return toolDiscovery.getTool(name);
  }

  getByCategory(category: ToolCategory): Tool[] {
    return Array.from(this.tools.values()).filter(t => t.category === category);
  }

  getAll(): Tool[] {
    return [...Array.from(this.tools.values()), ...toolDiscovery.getAllBuiltins()];
  }

  toSchemaList() {
    return Array.from(this.tools.values()).map(t => ({
      name: t.name,
      description: t.description,
      schema: t.schema,
    }));
  }

  async checkPermissionsSafe(tool: Tool, input: any): Promise<boolean> {
    const categoryName =
      tool.category === 'FileSystem' && tool.isDestructive ? 'filesystem:write'
      : tool.category === 'FileSystem' ? 'filesystem:read'
      : tool.category === 'Code' ? 'code:execution'
      : tool.category === 'Browser' ? 'browser:access'
      : tool.category === 'System' ? 'system:access'
      : 'general';

    let actionDesc = `Execute tool ${tool.name}`;
    if (input) {
      if (input.path) actionDesc += ` on ${input.path}`;
      if (input.url) actionDesc += ` on ${input.url}`;
      if (input.command) actionDesc += `: ${String(input.command).slice(0, 80)}`;
    }

    return permissionManager.checkPermission(tool.name, categoryName, actionDesc);
  }

  async execute(name: string, input: unknown, context: ToolContext): Promise<ToolResult> {
    const tool = this.getByName(name);
    if (!tool) {
      return { success: false, output: null, error: `Tool "${name}" not found. Available: ${Array.from(this.tools.keys()).join(', ')}`, duration_ms: 0 };
    }

    const sessionId = context.sessionId || 'default';
    const inputHash = await hashObject(input);

    await auditService.writeLog({
      session_id: sessionId,
      event_type: 'tool_execution_start',
      actor: 'agent',
      tool_name: tool.name,
      input_hash: inputHash,
      details: { input },
    });

    try {
      const isGranted = await this.checkPermissionsSafe(tool, input);
      if (!isGranted) {
        throw new PermissionDeniedError(`Permission denied for ${tool.name}`);
      }
    } catch (e: any) {
      await auditService.writeLog({
        session_id: sessionId,
        event_type: 'tool_execution_end',
        actor: 'agent',
        tool_name: tool.name,
        input_hash: inputHash,
        success: false,
        details: { error: e.message },
      });
      return { success: false, output: null, error: e.message, duration_ms: 0 };
    }

    const startTime = Date.now();
    try {
      const result = await tool.execute(input, context);
      const duration_ms = Date.now() - startTime;
      const outputHash = await hashObject(result.output);

      await auditService.writeLog({
        session_id: sessionId,
        event_type: 'tool_execution_end',
        actor: 'agent',
        tool_name: tool.name,
        input_hash: inputHash,
        output_hash: outputHash,
        success: result.success,
        details: { output: typeof result.output === 'string' ? result.output.slice(0, 500) : result.output, error: result.error, duration_ms },
      });

      return { ...result, duration_ms };
    } catch (e: any) {
      const duration_ms = Date.now() - startTime;
      await auditService.writeLog({
        session_id: sessionId,
        event_type: 'tool_execution_end',
        actor: 'agent',
        tool_name: tool.name,
        input_hash: inputHash,
        success: false,
        details: { error: e.message, duration_ms },
      });
      return { success: false, output: null, error: e.message, duration_ms };
    }
  }
}

export const globalRegistry = new ToolRegistry();
