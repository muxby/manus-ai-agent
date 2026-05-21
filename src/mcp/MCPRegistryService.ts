/**
 * MCPRegistryService - Configurable MCP (Model Context Protocol) Server Registry
 * Task 13: Configurable MCP Server Registry
 */

import { configManager } from '../config/ConfigManager';
import { MCPServerConfig } from '../config/types';

export interface MCPConnection {
  config: MCPServerConfig;
  status: 'connected' | 'disconnected' | 'error';
  lastHealthCheck?: number;
  error?: string;
}

export class MCPRegistryService {
  private static instance: MCPRegistryService;
  private connections: Map<string, MCPConnection> = new Map();
  private healthIntervals: Map<string, number> = new Map();

  static getInstance(): MCPRegistryService {
    if (!MCPRegistryService.instance) {
      MCPRegistryService.instance = new MCPRegistryService();
    }
    return MCPRegistryService.instance;
  }

  getAllServers(): MCPServerConfig[] {
    return configManager.getSection('mcp').servers;
  }

  getServer(id: string): MCPServerConfig | undefined {
    return this.getAllServers().find((s) => s.id === id);
  }

  getConnection(id: string): MCPConnection | undefined {
    return this.connections.get(id);
  }

  async connectServer(id: string): Promise<MCPConnection> {
    const config = this.getServer(id);
    if (!config) {
      throw new Error(`MCP server ${id} not found`);
    }

    const connection: MCPConnection = {
      config,
      status: 'disconnected',
    };

    try {
      // In a real implementation, this would establish stdio/SSE/WebSocket connection
      connection.status = 'connected';
      this.connections.set(id, connection);

      if (config.healthCheck.enabled) {
        this.startHealthCheck(id, config.healthCheck.intervalMs);
      }

      return connection;
    } catch (e: any) {
      connection.status = 'error';
      connection.error = e.message;
      this.connections.set(id, connection);
      return connection;
    }
  }

  async disconnectServer(id: string): Promise<void> {
    this.stopHealthCheck(id);
    this.connections.delete(id);
  }

  async restartServer(id: string): Promise<MCPConnection> {
    await this.disconnectServer(id);
    return this.connectServer(id);
  }

  private startHealthCheck(id: string, intervalMs: number): void {
    this.stopHealthCheck(id);
    const interval = window.setInterval(async () => {
      await this.pingServer(id);
    }, intervalMs);
    this.healthIntervals.set(id, interval);
  }

  private stopHealthCheck(id: string): void {
    const interval = this.healthIntervals.get(id);
    if (interval) {
      clearInterval(interval);
      this.healthIntervals.delete(id);
    }
  }

  private async pingServer(id: string): Promise<void> {
    const connection = this.connections.get(id);
    if (!connection) return;

    try {
      // In a real implementation, send ping via the transport
      connection.lastHealthCheck = Date.now();
      connection.status = 'connected';
    } catch (e: any) {
      connection.status = 'error';
      connection.error = e.message;
    }
  }

  getActiveConnections(): MCPConnection[] {
    return Array.from(this.connections.values());
  }

  getAvailableTools(): Array<{ serverId: string; toolName: string }> {
    const tools: Array<{ serverId: string; toolName: string }> = [];
    for (const [id, conn] of this.connections) {
      if (conn.status === 'connected' && conn.config.capabilities.tools) {
        // In a real implementation, list tools from the server
        tools.push({ serverId: id, toolName: `${id}_tool` });
      }
    }
    return tools;
  }

  dispose(): void {
    for (const id of this.healthIntervals.keys()) {
      this.stopHealthCheck(id);
    }
    this.connections.clear();
  }
}

export const mcpRegistryService = MCPRegistryService.getInstance();
