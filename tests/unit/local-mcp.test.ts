import { afterEach, describe, expect, it, vi } from 'vitest';
import { discoverLocalMCP, localMCPEndpoint } from '../../src/agent-core/mcp';
import { LOCAL_MCP_STORAGE_KEY, MAX_LOCAL_MCP_STORAGE_BYTES, MAX_LOCAL_MCP_ENDPOINTS,
  loadLocalMcpInventory, saveLocalMcpInventory, validateLocalMcpMetadata } from '../../src/lib/localMcpInventory';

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

describe('bounded local MCP endpoint metadata storage', () => {
  afterEach(()=>vi.unstubAllGlobals());
  const one={name:'Garden',endpoint:'http://127.0.0.1:8765/mcp'};
  const two={name:'Other',endpoint:'http://127.0.0.1:8766/mcp'};
  const three={name:'Third',endpoint:'http://127.0.0.1:8767/mcp'};
  function store(initial:string|null){
    const map=new Map<string,string>([['unrelated','keep']]);
    if(initial!==null)map.set(LOCAL_MCP_STORAGE_KEY,initial);
    return {getItem:vi.fn((key:string)=>map.get(key)??null),
      setItem:vi.fn((key:string,value:string)=>{map.set(key,value);}),
      external:(value:string|null)=>{if(value===null)map.delete(LOCAL_MCP_STORAGE_KEY);else map.set(LOCAL_MCP_STORAGE_KEY,value);}};
  }

  it('keeps v1 array format, canonical bounded metadata and ordinary Unicode labels without any request',()=>{
    const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
    const storage=store(null);
    const opened=loadLocalMcpInventory(storage);
    expect(opened).toEqual({raw:null,entries:[]});
    expect(storage.setItem).not.toHaveBeenCalled();
    const saved=saveLocalMcpInventory(storage,opened,[validateLocalMcpMetadata('  اردو 👩‍💻 ','http://LOCALHOST:8765/mcp'),two]);
    expect(saved.entries).toEqual([{name:'اردو 👩‍💻',endpoint:'http://localhost:8765/mcp'},two]);
    expect(JSON.parse(storage.getItem(LOCAL_MCP_STORAGE_KEY)!)).toEqual(saved.entries);
    expect(loadLocalMcpInventory(storage)).toEqual(saved);
    expect(Object.isFrozen(saved.entries)).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    '{invalid', 'null','{"version":2,"private":"private-metadata-canary"}',
    JSON.stringify([{...one,command:'private-metadata-canary'}]),
    JSON.stringify([{...one,endpoint:'https://remote.invalid/mcp'}]),
    JSON.stringify([{...one,endpoint:'http://user:pass@localhost/mcp'}]),
    JSON.stringify([{...one,name:'bad\u200f label'}]),
    JSON.stringify([one,{...one,name:'Duplicate'}]),
    JSON.stringify(Array.from({length:MAX_LOCAL_MCP_ENDPOINTS+1},(_,i)=>({name:'n'+i,endpoint:'http://localhost:8765/mcp'+i}))),
    ' '.repeat(MAX_LOCAL_MCP_STORAGE_BYTES+1),
    'é'.repeat(MAX_LOCAL_MCP_STORAGE_BYTES/2+1),
  ])('never drops invalid or oversized stored rows or overwrites unreadable data',raw=>{
    const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
    const storage=store(raw);
    expect(()=>loadLocalMcpInventory(storage)).toThrow('Saved MCP endpoints could not be read. Existing storage was not changed.');
    // Even a fabricated observation cannot make unreadable prior data writable.
    expect(()=>saveLocalMcpInventory(storage,{raw,entries:[]},[one])).toThrow('Saved MCP endpoints could not be read');
    expect(storage.getItem(LOCAL_MCP_STORAGE_KEY)).toBe(raw);
    expect(storage.getItem('unrelated')).toBe('keep');
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses stale add or removal after same-window replacement or clear, then permits explicit retry from current list',()=>{
    const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
    const storage=store(JSON.stringify([one,two]));
    const opened=loadLocalMcpInventory(storage);
    for(const raw of [JSON.stringify([{...one,name:'Renamed'},three]),null]){
      storage.external(raw);
      for(const next of [[...opened.entries,three],[two]]){
        expect(()=>saveLocalMcpInventory(storage,opened,next)).toThrow('Saved MCP endpoints changed');
        expect(storage.getItem(LOCAL_MCP_STORAGE_KEY)).toBe(raw);
      }
      expect(storage.setItem).not.toHaveBeenCalled();
    }
    storage.external(JSON.stringify([three]));
    const latest=loadLocalMcpInventory(storage);
    expect(saveLocalMcpInventory(storage,latest,[...latest.entries,two]).entries).toEqual([three,two]);
    expect(storage.setItem).toHaveBeenCalledOnce();
    expect(storage.getItem('unrelated')).toBe('keep');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects normalized overlong addresses and invisible direction controls before saving; no endpoint is contacted',()=>{
    const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
    expect(()=>validateLocalMcpMetadata('Name','http://127.0.0.1:8765/'+ 'ا'.repeat(200))).toThrow('normalized local MCP endpoint is too long');
    for(const control of ['\u061c','\u200e','\u200f','\u202a','\u202b','\u202c','\u202d','\u202e','\u2066','\u2067','\u2068','\u2069']){
      expect(()=>validateLocalMcpMetadata('a'+control+'b',one.endpoint)).toThrow('server label');
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports unavailable storage and failed writes without printing raw errors or claiming persistence',()=>{
    const storage=store(null);
    const opened=loadLocalMcpInventory(storage);
    storage.setItem.mockImplementation(()=>{throw Error('private-write-canary');});
    expect(()=>saveLocalMcpInventory(storage,opened,[one])).toThrow('Could not save MCP settings. No changes were saved.');
    expect(storage.getItem(LOCAL_MCP_STORAGE_KEY)).toBeNull();
    storage.getItem.mockImplementation(()=>{throw Error('private-read-canary');});
    expect(()=>loadLocalMcpInventory(storage)).toThrow('Local MCP settings storage is unavailable.');
  });
});
