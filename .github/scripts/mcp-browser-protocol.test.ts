import {expect,it} from 'vitest';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {discoverLocalMCP,localMCPEndpoint} from '../../src/agent-core/mcp';
import {loadLocalMcpInventory,saveLocalMcpInventory,validateLocalMcpMetadata,LOCAL_MCP_STORAGE_KEY} from '../../src/lib/localMcpInventory';
it('independently verifies real loopback selection at every request and bounded empty SSE priming',async()=>{
  const methods:string[]=[];
  let phase='none',raw:string|null=null;
  const storage={getItem:(key:string)=>key===LOCAL_MCP_STORAGE_KEY?raw:null,setItem:(key:string,value:string)=>{if(key===LOCAL_MCP_STORAGE_KEY)raw=value;}};
  const server=createServer(async(req,res)=>{
    if(req.socket.remoteAddress!=='127.0.0.1'||req.method!=='POST')return res.writeHead(403).end();
    let text='';for await(const part of req){text+=part;if(text.length>8192)return res.writeHead(413).end();}
    const body=JSON.parse(text);methods.push(body.method);
    if(body.method===phase)raw=null;
    if(body.method==='initialize'){
      if(phase==='oversize'){
        res.writeHead(200,{'Content-Type':'text/event-stream'});
        res.end('id: prime\ndata:\n\n'.repeat(5000));return;
      }
      res.writeHead(200,{'Content-Type':'text/event-stream','MCP-Session-Id':'reviewed-local'});
      res.write('id: first\r\ndata:\r\n\r\n');res.write('id: second\ndata: \n\n');
      res.end('data: '+JSON.stringify({jsonrpc:'2.0',id:1,result:{protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'Inert',version:'1'}}})+'\n\n');return;
    }
    if(req.headers['mcp-session-id']!=='reviewed-local'||req.headers['mcp-protocol-version']!=='2025-11-25')
      return res.writeHead(400).end();
    if(body.method==='notifications/initialized'){res.writeHead(202).end();return;}
    if(body.method==='tools/list'){
      res.writeHead(200,{'Content-Type':'text/event-stream'});res.write('id: list\r\ndata:\r\n\r\n');
      res.end('data: '+JSON.stringify({jsonrpc:'2.0',id:2,result:{tools:[{name:'fixture',inputSchema:{type:'object'}}],nextCursor:'not-followed'}})+'\r\n\r\n');return;
    }
    res.writeHead(405).end();
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const endpoint='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/review';
  try{
    const legacy={name:'Historical',endpoint:'http://localhost:8765/mcp'};raw=JSON.stringify([legacy]);
    const prior=loadLocalMcpInventory(storage);
    const saved=saveLocalMcpInventory(storage,prior,[legacy,validateLocalMcpMetadata('Review',endpoint)]);
    const snapshot=raw;
    expect(saved.entries).toHaveLength(2);expect(methods).toEqual([]);
    expect(()=>localMCPEndpoint(legacy.endpoint)).toThrow();expect(raw).toBe(snapshot);
    const selected=()=>{const current=loadLocalMcpInventory(storage);return current.raw===snapshot&&current.entries.some(x=>x.endpoint===endpoint);};
    raw=null;await expect(discoverLocalMCP(endpoint,undefined,selected)).rejects.toThrow('Saved MCP endpoints changed');expect(methods).toEqual([]);
    for(const [label,count] of [['initialize',1],['notifications/initialized',2],['tools/list',3]] as const){
      raw=snapshot;phase=label;methods.length=0;
      await expect(discoverLocalMCP(endpoint,undefined,selected)).rejects.toThrow('Saved MCP endpoints changed');
      expect(methods).toEqual(['initialize','notifications/initialized','tools/list'].slice(0,count));
    }
    raw=snapshot;phase='none';methods.length=0;
    expect(await discoverLocalMCP(endpoint,undefined,selected)).toMatchObject({hasMoreTools:true,tools:[{name:'fixture'}]});
    expect(methods).toEqual(['initialize','notifications/initialized','tools/list']);
    const shortened=saveLocalMcpInventory(storage,loadLocalMcpInventory(storage),[saved.entries[1]]);
    expect(shortened.entries).toEqual([saved.entries[1]]);expect(methods).toHaveLength(3);
    phase='oversize';methods.length=0;
    await expect(discoverLocalMCP(endpoint)).rejects.toThrow('exceeded 64 KiB');expect(methods).toEqual(['initialize']);
  }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
