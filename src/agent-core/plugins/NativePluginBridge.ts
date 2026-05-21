


import { spawn, ChildProcess } from 'child_process';
import { ManusPluginAPI } from './types';

export class NativePluginBridge {
  private process: ChildProcess | null = null;
  private api: ManusPluginAPI;
  private pluginId: string;

  constructor(pluginId: string, executablePath: string, api: ManusPluginAPI) {
    this.pluginId = pluginId;
    this.api = api;

    this.process = spawn(executablePath, [], {
      stdio: ['pipe', 'pipe', 'inherit']
    });

    if (this.process.stdout) {
      this.process.stdout.on('data', (data) => {
        this.handleMessage(data.toString());
      });
    }

    this.process.on('close', (code) => {
      console.log(`[Plugin:${this.pluginId}] exited with code ${code}`);
    });
  }

  private handleMessage(rawData: string) {
    try {
      const messages = rawData.trim().split('\\n');
      for (const msg of messages) {
        if (!msg) continue;
        const payload = JSON.parse(msg);
        if (payload.type === 'callApi') {
          this.executeApi(payload.method, payload.args, payload.id);
        }
      }
    } catch (err) {
      console.error(`[Plugin:${this.pluginId}] Error parsing message:`, err);
    }
  }

  private async executeApi(method: string, args: any[], messageId: string) {
    try {
      const result = await (this.api as any)[method](...args);
      this.sendMessage({ id: messageId, result });
    } catch (error: any) {
      this.sendMessage({ id: messageId, error: error.message });
    }
  }

  public sendMessage(message: any) {
    if (this.process?.stdin) {
      this.process.stdin.write(JSON.stringify(message) + '\\n');
    }
  }

  public kill() {
    if (this.process) {
      this.process.kill();
    }
  }
}

