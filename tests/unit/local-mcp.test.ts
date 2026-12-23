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

  function toolList(tools: unknown[]) {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({jsonrpc:'2.0',id:1,result:{
        protocolVersion:'2025-11-25', capabilities:{tools:{}}, serverInfo:{name:'Test fixture',version:'1'},
      }}))
      .mockResolvedValueOnce(new Response(null,{status:202}))
      .mockResolvedValueOnce(Response.json({jsonrpc:'2.0',id:2,result:{tools}}));
    vi.stubGlobal('fetch',fetch);
    return fetch;
  }

  it('keeps remote schema references and markup as inert JSON text, with visible direction control escapes', async () => {
    const schema = { type:'object', properties:{ answer:{
      $ref:'https://schema.invalid/spec.json', description:'<b>literal</b>\u202e',
    }}};
    const outputSchema = { type:'object', properties:{ count:{ type:'number' }}};
    const fetch = toolList([{name:'list',inputSchema:schema,outputSchema}]);
    const {tools:[tool]} = await discoverLocalMCP('http://127.0.0.1:8765/mcp');
    expect(tool.inputSchema).toMatchObject({json:expect.stringContaining('literal</b>\\u202e')});
    expect('json' in tool.inputSchema && JSON.parse(tool.inputSchema.json)).toEqual(schema);
    expect(tool.outputSchema && 'json' in tool.outputSchema && JSON.parse(tool.outputSchema.json)).toEqual(outputSchema);
    expect(fetch.mock.calls.map(([url,init]) => [url,JSON.parse(init.body).method])).toEqual([
      ['http://127.0.0.1:8765/mcp','initialize'],
      ['http://127.0.0.1:8765/mcp','notifications/initialized'],
      ['http://127.0.0.1:8765/mcp','tools/list'],
    ]);
  });

  it('omits oversized or deeply nested schemas without hiding benign tool metadata', async () => {
    let nested: object = {};
    for (let i=0;i<32;i++) nested = {properties:{child:nested}};
    toolList([
      {name:'big',inputSchema:{type:'object',description:'🧪'.repeat(2200)},outputSchema:{type:'string'}},
      {name:'deep',inputSchema:{type:'object',properties:nested}},
    ]);
    const {tools} = await discoverLocalMCP('http://127.0.0.1:8765/mcp');
    expect(tools).toEqual([
      {name:'big',inputSchema:{unavailable:'size'},outputSchema:{unavailable:'invalid'}},
      {name:'deep',inputSchema:{unavailable:'size'}},
    ]);
  });
});
