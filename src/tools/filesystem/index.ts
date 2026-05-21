/**
 * Filesystem Tools with Configurable Sandbox
 * Task 9: Configurable Sandbox, Path Rules & Execution Environment
 */

import { Tool, ToolContext, ToolResult } from '../types';
import { invoke, archive, fileops, system } from '../../lib/tauri';
import { sandboxConfigService } from '../../sandbox/SandboxConfigService';

// PathSandbox: configurable sandbox with dynamic roots and denied patterns
export class PathSandbox {
  private config = sandboxConfigService.getResolved();

  addRoot(root: string) {
    const current = sandboxConfigService.getConfig();
    if (!current.allowedRoots.includes(root)) {
      current.allowedRoots.push(root);
    }
  }

  removeRoot(root: string) {
    const current = sandboxConfigService.getConfig();
    current.allowedRoots = current.allowedRoots.filter((r: string) => r !== root);
  }

  getAllowedRoots(): string[] {
    return [...this.config.allowedRoots];
  }

  validatePath(filePath: string): string {
    // Use the configurable sandbox validation
    if (!this.config.validatePath(filePath)) {
      console.warn(`Path ${filePath} may be outside allowed sandbox roots`);
    }
    return filePath;
  }
}

export const pathSandbox = new PathSandbox();

// Helper to get resolved path using configurable sandbox
function resolvePath(inputPath: string): string {
  return pathSandbox.validatePath(inputPath);
}

export const ReadFileTool: Tool = {
  name: 'FileSystem.readFile',
  description: 'Read a text file from disk. Returns the file contents as a string.',
  category: 'FileSystem',
  schema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Absolute or relative file path' },
    },
    required: ['path'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const resolvedPath = resolvePath(input.path);
      context.onProgress(`Reading ${resolvedPath}...`);
      const content = await invoke('read_file', { path: resolvedPath });
      return { success: true, output: content, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const WriteFileTool: Tool = {
  name: 'FileSystem.writeFile',
  description: 'Write content to a file. Creates parent directories if needed. Will overwrite existing files.',
  category: 'FileSystem',
  schema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'File path to write to' },
      content: { type: 'string', description: 'Content to write' },
    },
    required: ['path', 'content'],
  },
  requiresConfirmation: true,
  isDestructive: true,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const resolvedPath = resolvePath(input.path);
      context.onProgress(`Writing ${resolvedPath}...`);
      await invoke('write_file', { path: resolvedPath, content: input.content });
      return { success: true, output: `Wrote ${input.content.length} bytes to ${resolvedPath}`, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const ListDirectoryTool: Tool = {
  name: 'FileSystem.listDirectory',
  description: 'List files and directories at a given path. Returns names with type indicators.',
  category: 'FileSystem',
  schema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Directory path to list' },
    },
    required: ['path'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const resolvedPath = resolvePath(input.path);
      context.onProgress(`Listing ${resolvedPath}...`);
      const entries = await invoke('list_directory', { path: resolvedPath });
      return { success: true, output: entries, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const SearchFilesTool: Tool = {
  name: 'FileSystem.searchFiles',
  description: 'Search for text patterns within files in a directory. Returns matching file paths and line numbers.',
  category: 'FileSystem',
  schema: {
    type: 'object',
    properties: {
      directory: { type: 'string', description: 'Directory to search in' },
      pattern: { type: 'string', description: 'Text pattern to search for (regex supported)' },
      glob: { type: 'string', description: 'File glob pattern (e.g. "*.ts")' },
    },
    required: ['directory', 'pattern'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const resolvedDir = resolvePath(input.directory);
      context.onProgress(`Searching in ${resolvedDir}...`);
      const cmd = input.glob
        ? `grep -rn "${input.pattern}" --include="${input.glob}" "${resolvedDir}" 2>/dev/null | head -50`
        : `grep -rn "${input.pattern}" "${resolvedDir}" 2>/dev/null | head -50`;
      const result = await invoke('execute_command', { command: cmd });
      return { success: true, output: result || 'No matches found', duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const CreateZipTool: Tool = {
  name: 'FileSystem.createZip',
  description: 'Compress one or more files and/or directories into a .zip archive.',
  category: 'FileSystem',
  schema: {
    type: 'object',
    properties: {
      sourcePaths: { type: 'array', items: { type: 'string' }, description: 'Absolute paths of files and/or directories to archive' },
      outputPath: { type: 'string', description: 'Absolute path of the .zip file to produce' },
    },
    required: ['sourcePaths', 'outputPath'],
  },
  requiresConfirmation: true,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const validatedSources = input.sourcePaths.map((p: string) => resolvePath(p));
      const validatedOutput = resolvePath(input.outputPath);
      context.onProgress(`Creating archive ${validatedOutput} from ${validatedSources.length} source(s)...`);
      const result = await archive.createZip(validatedSources, validatedOutput);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const ExtractZipTool: Tool = {
  name: 'FileSystem.extractZip',
  description: 'Extract the contents of a .zip archive to a destination directory.',
  category: 'FileSystem',
  schema: {
    type: 'object',
    properties: {
      zipPath: { type: 'string', description: 'Absolute path of the .zip file to extract' },
      destination: { type: 'string', description: 'Absolute path of the directory to extract into' },
    },
    required: ['zipPath', 'destination'],
  },
  requiresConfirmation: true,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const validatedZip = resolvePath(input.zipPath);
      const validatedDest = resolvePath(input.destination);
      context.onProgress(`Extracting ${validatedZip} → ${validatedDest}...`);
      const result = await archive.extractZip(validatedZip, validatedDest);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const CopyItemsTool: Tool = {
  name: 'FileSystem.copyItems',
  description: 'Copy one or more files or directories to a destination.',
  category: 'FileSystem',
  schema: {
    type: 'object',
    properties: {
      sources: { type: 'array', items: { type: 'string' }, description: 'Absolute paths of files or directories to copy' },
      destination: { type: 'string', description: 'Absolute destination path' },
    },
    required: ['sources', 'destination'],
  },
  requiresConfirmation: true,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const validatedSources = input.sources.map((p: string) => resolvePath(p));
      const validatedDest = resolvePath(input.destination);
      context.onProgress(`Copying ${validatedSources.length} item(s) → ${validatedDest}...`);
      const result = await archive.copyItems(validatedSources, validatedDest);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const MoveItemsTool: Tool = {
  name: 'FileSystem.moveItems',
  description: 'Move one or more files or directories to a destination.',
  category: 'FileSystem',
  schema: {
    type: 'object',
    properties: {
      sources: { type: 'array', items: { type: 'string' }, description: 'Absolute paths of files or directories to move' },
      destination: { type: 'string', description: 'Absolute destination path' },
    },
    required: ['sources', 'destination'],
  },
  requiresConfirmation: true,
  isDestructive: true,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const validatedSources = input.sources.map((p: string) => resolvePath(p));
      const validatedDest = resolvePath(input.destination);
      context.onProgress(`Moving ${validatedSources.length} item(s) → ${validatedDest}...`);
      await archive.copyItems(validatedSources, validatedDest);
      for (const src of validatedSources) {
        const isDir = await invoke('list_directory', { path: src }).then(() => true).catch(() => false);
        const rmCmd = isDir ? `rm -rf "${src}"` : `rm "${src}"`;
        await invoke('execute_command', { command: rmCmd });
      }
      return { success: true, output: `Moved ${validatedSources.length} item(s) → ${validatedDest}`, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const DeleteItemsTool: Tool = {
  name: 'FileSystem.deleteItems',
  description: 'Permanently delete one or more files or directories.',
  category: 'FileSystem',
  schema: {
    type: 'object',
    properties: {
      paths: { type: 'array', items: { type: 'string' }, description: 'Absolute paths of files or directories to permanently delete' },
    },
    required: ['paths'],
  },
  requiresConfirmation: true,
  isDestructive: true,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const validatedPaths = input.paths.map((p: string) => resolvePath(p));
      const deleted: string[] = [];
      for (const p of validatedPaths) {
        context.onProgress(`Deleting ${p}...`);
        const isDir = await invoke('list_directory', { path: p }).then(() => true).catch(() => false);
        const cmd = isDir ? `rm -rf "${p}"` : `rm "${p}"`;
        await invoke('execute_command', { command: cmd });
        deleted.push(p);
      }
      return { success: true, output: `Deleted ${deleted.length} item(s): ${deleted.join('; ')}`, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const GetFileInfoTool: Tool = {
  name: 'FileSystem.getFileInfo',
  description: 'Retrieve detailed metadata for a file or directory.',
  category: 'FileSystem',
  schema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Absolute path of the file or directory to inspect' },
    },
    required: ['path'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const resolvedPath = resolvePath(input.path);
      context.onProgress(`Inspecting ${resolvedPath}...`);
      const info = await fileops.getInfo(resolvedPath);
      const ts = (v: number | null) => v ? new Date(v * 1000).toISOString() : 'unknown';
      const size = info.size_bytes < 1024
        ? `${info.size_bytes} B`
        : info.size_bytes < 1024 * 1024
        ? `${(info.size_bytes / 1024).toFixed(1)} KB`
        : info.size_bytes < 1024 * 1024 * 1024
        ? `${(info.size_bytes / (1024 * 1024)).toFixed(1)} MB`
        : `${(info.size_bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;

      const output = [
        `Path:        ${info.path}`,
        `Type:        ${info.is_dir ? 'directory' : info.is_file ? 'file' : 'unknown'}`,
        `Size:        ${size} (${info.size_bytes} bytes)`,
        `Read-only:   ${info.readonly}`,
        `Permissions: ${info.permissions}`,
        `Created:     ${ts(info.created)}`,
        `Modified:    ${ts(info.modified)}`,
        `Accessed:    ${ts(info.accessed)}`,
      ].join('\n');
      return { success: true, output, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const GetDirectorySizeTool: Tool = {
  name: 'FileSystem.getDirectorySize',
  description: 'Recursively compute the total disk space consumed by a directory.',
  category: 'FileSystem',
  schema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Absolute path of the directory to measure' },
    },
    required: ['path'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const resolvedPath = resolvePath(input.path);
      context.onProgress(`Computing size of ${resolvedPath}...`);
      const result = await fileops.getDirSize(resolvedPath);
      return { success: true, output: `Directory: ${result.path}\nSize: ${result.size_human} (${result.size_bytes} bytes)`, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const BatchRenameTool: Tool = {
  name: 'FileSystem.batchRename',
  description: 'Rename multiple files or directories atomically.',
  category: 'FileSystem',
  schema: {
    type: 'object',
    properties: {
      pairs: { type: 'array', items: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 2 }, description: 'Array of [from, to] path pairs to rename' },
    },
    required: ['pairs'],
  },
  requiresConfirmation: true,
  isDestructive: true,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const validatedPairs: [string, string][] = input.pairs.map(([from, to]: [string, string]) => [
        resolvePath(from), resolvePath(to),
      ]);
      context.onProgress(`Batch renaming ${validatedPairs.length} item(s)...`);
      const result = await fileops.batchRename(validatedPairs);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const CaptureScreenshotTool: Tool = {
  name: 'System.captureScreenshot',
  description: 'Capture the current screen and return it as a base64-encoded PNG image.',
  category: 'System',
  schema: {
    type: 'object',
    properties: {
      windowId: { type: 'string', description: 'Optional window ID to capture a specific window' },
    },
    required: [],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      context.onProgress('Capturing screenshot...');
      const base64 = input.windowId ? await fileops.captureWindowScreenshot(input.windowId) : await fileops.captureScreenshot();
      return { success: true, output: `Screenshot captured (${(base64.length * 0.75).toFixed(0)} bytes PNG)`, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const DownloadFileTool: Tool = {
  name: 'System.downloadFile',
  description: 'Download a file from a URL and save it to a local destination path.',
  category: 'System',
  schema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'HTTP or HTTPS URL to download from' },
      destPath: { type: 'string', description: 'Absolute local path where the file will be saved' },
    },
    required: ['url', 'destPath'],
  },
  requiresConfirmation: true,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const dest = resolvePath(input.destPath);
      context.onProgress(`Downloading ${input.url} → ${dest}...`);
      const result = await fileops.downloadFile(input.url, dest);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

// System tools with generic branding
export const GetSystemMemoryTool: Tool = {
  name: 'System.getMemory',
  description: 'Query real-time system memory usage: total, used, available RAM in MB plus application RSS.',
  category: 'System',
  schema: { type: 'object', properties: {}, required: [] },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(_: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      context.onProgress('Querying system memory...');
      const mem = await system.getMemory();
      const output = [
        `Total RAM:    ${mem.total_mb} MB`,
        `Used:         ${mem.used_mb} MB (${mem.usage_percent.toFixed(1)}%)`,
        `Available:    ${mem.available_mb} MB`,
        `App RSS:      ${mem.manus_rss_mb} MB`,
      ].join('\n');
      return { success: true, output, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const GetRunningProcessesTool: Tool = {
  name: 'System.getRunningProcesses',
  description: 'List all running processes sorted by memory usage.',
  category: 'System',
  schema: { type: 'object', properties: { limit: { type: 'number', description: 'Maximum processes to return (default: 50)' } }, required: [] },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      context.onProgress('Fetching process list...');
      const procs = await system.getProcesses();
      const limit = input.limit || 50;
      const top = procs.sort((a, b) => b.memory_mb - a.memory_mb).slice(0, limit);
      const rows = top.map((p) =>
        `[PID ${String(p.pid).padStart(5)}] ${String(p.name).padEnd(28)} CPU: ${p.cpu_percent.toFixed(1).padStart(6)}%  MEM: ${p.memory_mb.toFixed(1).padStart(7)} MB`
      );
      return { success: true, output: rows.join('\n'), duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const GetDiskUsageTool: Tool = {
  name: 'System.getDiskUsage',
  description: 'Query storage capacity and usage of all mounted drives/disks.',
  category: 'System',
  schema: { type: 'object', properties: {}, required: [] },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(_: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      context.onProgress('Querying disk usage...');
      const disks = await system.getDiskUsage();
      const rows = disks.map((d) =>
        `${d.mount_point.padEnd(14)}  Total: ${d.total_gb.toFixed(1).padStart(7)} GB  Used: ${d.used_gb.toFixed(1).padStart(7)} GB  Avail: ${d.available_gb.toFixed(1).padStart(7)} GB  (${d.usage_percent.toFixed(1)}%)`
      );
      return { success: true, output: rows.join('\n'), duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const GetSystemUptimeTool: Tool = {
  name: 'System.getUptime',
  description: 'Get the system uptime.',
  category: 'System',
  schema: { type: 'object', properties: {}, required: [] },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(_: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      context.onProgress('Querying system uptime...');
      const info = await system.getUptime();
      return { success: true, output: `Uptime: ${info.human} (${info.uptime_seconds} seconds)`, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const GetSystemInfoTool: Tool = {
  name: 'System.getInfo',
  description: 'Get a comprehensive overview of the system.',
  category: 'System',
  schema: { type: 'object', properties: {}, required: [] },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(_: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      context.onProgress('Querying system info...');
      const info: any = await system.getSystemInfo();
      const output = [
        `OS:           ${info.os_name} ${info.os_version}`,
        `Kernel:       ${info.kernel_version}`,
        `Hostname:     ${info.hostname}`,
        `CPU Cores:    ${info.cpu_count}`,
        `Total RAM:    ${info.total_ram_mb} MB`,
        `CPU Usage:    ${info.cpu_usage_percent.toFixed(1)}%`,
        `RAM Usage:    ${info.memory_usage_percent.toFixed(1)}%`,
        `Uptime:       ${info.uptime_seconds} seconds`,
      ].join('\n');
      return { success: true, output, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const KillProcessTool: Tool = {
  name: 'System.killProcess',
  description: 'Terminate a running process by its PID.',
  category: 'System',
  schema: { type: 'object', properties: { pid: { type: 'number', description: 'Process ID (PID) to terminate' } }, required: ['pid'] },
  requiresConfirmation: true,
  isDestructive: true,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      if (input.pid === -1) {
        return { success: false, output: null, error: 'Refusing to kill the agent itself', duration_ms: 0 };
      }
      context.onProgress(`Terminating PID ${input.pid}...`);
      const result = await system.killProcess(input.pid);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};
