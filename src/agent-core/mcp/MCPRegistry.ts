


import { MCPClient, MCPServerConfig } from './MCPClient';

export class MCPRegistry {
  private servers: Map<string, MCPClient> = new Map();

  public async registerServer(config: MCPServerConfig): Promise<void> {
    const client = new MCPClient(config);
    await client.connect();
    this.servers.set(config.id, client);
    console.log(`[MCPRegistry] Registered server ${config.name}`);
  }

  public unregisterServer(id: string) {
    // client.disconnect()
    this.servers.delete(id);
  }

  public getServers(): MCPClient[] {
    return Array.from(this.servers.values());
  }

  public getAllTools() {
    return Array.from(this.servers.values()).flatMap(server => server.tools);
  }
}

export const globalMCPRegistry = new MCPRegistry();

