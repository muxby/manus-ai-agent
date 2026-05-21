/**
 * MCP Client with Configurable Server Registry
 * Task 13: Configurable MCP Server Registry
 */

import { configManager } from '../../config/ConfigManager';
import { mcpRegistryService } from '../../mcp/MCPRegistryService';

export interface MCPTool {
  name: string;
  description: string;
  inputSchema: any;
}

export interface MCPClient {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  listTools(): Promise<MCPTool[]>;
  callTool(name: string, args: any): Promise<any>;
  healthCheck(): Promise<boolean>;
}

export class MCPClientManager {
  private clients: Map<string, MCPClient> = new Map();

  async initialize(): Promise<void> {
    const config = configManager.getSection('mcp');
    if (!config.enableRegistry) return;

    for (const server of config.servers) {
      if (server.enabled) {
        try {
          await mcpRegistryService.connectServer(server.id);
          console.log(`MCP server connected: ${server.name}`);
        } catch (e: any) {
          console.warn(`Failed to connect MCP server ${server.name}:`, e.message);
        }
      }
    }
  }

  getActiveClients(): Array<{ serverId: string; client: MCPClient }> {
    const result: Array<{ serverId: string; client: MCPClient }> = [];
    for (const [id, client] of this.clients) {
      result.push({ serverId: id, client });
    }
    return result;
  }

  async listAllTools(): Promise<Array<{ serverId: string; tool: MCPTool }>> {
    const allTools: Array<{ serverId: string; tool: MCPTool }> = [];
    for (const { serverId, client } of this.getActiveClients()) {
      try {
        const tools = await client.listTools();
        for (const tool of tools) {
          allTools.push({ serverId, tool });
        }
      } catch (e) {
        console.warn(`Failed to list tools for ${serverId}:`, e);
      }
    }
    return allTools;
  }

  async callTool(serverId: string, toolName: string, args: any): Promise<any> {
    const client = this.clients.get(serverId);
    if (!client) {
      throw new Error(`MCP client for server ${serverId} not found`);
    }
    return client.callTool(toolName, args);
  }

  async dispose(): Promise<void> {
    for (const [id] of this.clients) {
      await mcpRegistryService.disconnectServer(id);
    }
    this.clients.clear();
    mcpRegistryService.dispose();
  }
}

export const mcpClientManager = new MCPClientManager();
