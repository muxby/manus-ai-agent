import { afterEach, describe, expect, it, vi } from 'vitest';
import { discoverLocalMCP, localMCPEndpoint } from '../../src/agent-core/mcp';

describe('bounded local MCP discovery', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(['https://remote.invalid/mcp','http://192.168.0.7/mcp','http://user:pass@localhost/mcp','http://localhost/mcp?token=x','http://localhost/mcp#secret','file:///tmp/mcp','npx mcp-server'])('rejects %s before making a request', async endpoint => {
    const fetch = vi.fn(); vi.stubGlobal('fetch',fetch);
    await expect(discoverLocalMCP(endpoint)).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('normalizes supported loopback forms', () => {
    expect(localMCPEndpoint('http://localhost:8765/mcp')).toBe('http://localhost:8765/mcp');
    expect(localMCPEndpoint('http://[::1]:8765/mcp')).toBe('http://[::1]:8765/mcp');
  });

  it('rejects an oversized response even without a content-length header', async () => {
    const fetch = vi.fn(async () => new Response('x'.repeat(64*1024+1), {headers:{'Content-Type':'application/json'}}));
    vi.stubGlobal('fetch',fetch);
    await expect(discoverLocalMCP('http://127.0.0.1:8765/mcp')).rejects.toThrow('exceeded 64 KiB');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not continue an unsupported protocol handshake', async () => {
    const fetch = vi.fn(async () => Response.json({jsonrpc:'2.0',id:1,result:{protocolVersion:'2030-01-01'}}));
    vi.stubGlobal('fetch',fetch);
    await expect(discoverLocalMCP('http://127.0.0.1:8765/mcp')).rejects.toThrow('unsupported MCP version');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
