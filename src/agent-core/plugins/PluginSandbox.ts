


import * as vm from 'vm';
import { ManusPluginAPI } from './types';

export class PluginSandbox {
  private context: vm.Context;
  private api: ManusPluginAPI;
  private pluginId: string;

  constructor(pluginId: string, api: ManusPluginAPI) {
    this.pluginId = pluginId;
    this.api = api;

    const sandboxGlobal = {
      api: this.api,
      console: {
        log: (...args: any[]) => console.log(`[Plugin:${this.pluginId}]`, ...args),
        warn: (...args: any[]) => console.warn(`[Plugin:${this.pluginId}]`, ...args),
        error: (...args: any[]) => console.error(`[Plugin:${this.pluginId}]`, ...args),
      },
      fetch: this.restrictedFetch.bind(this),
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      Buffer,
    };

    this.context = vm.createContext(sandboxGlobal);
  }

  public run(code: string): any {
    const script = new vm.Script(code, {
      filename: `plugin-${this.pluginId}.js`,
    });
    return script.runInContext(this.context, { timeout: 10000 });
  }

  private async restrictedFetch(url: string, init?: RequestInit): Promise<Response> {
    // Basic allowlisting could be done here based on plugin permissions.
    // For now, we rate limit / allowlist logic can go here.
    const allowedDomains = ['api.github.com', 'api.openweathermap.org'];
    try {
      const parsedUrl = new URL(url);
      if (!allowedDomains.some(d => parsedUrl.hostname.endsWith(d))) {
        throw new Error(`Domain ${parsedUrl.hostname} is not allowed by this plugin.`);
      }
      return fetch(url, init);
    } catch (err: any) {
      if (err.message.includes('not allowed')) {
        throw err;
      }
      throw new Error('Invalid URL');
    }
  }
}

