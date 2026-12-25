import { expect, it } from 'vitest';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { discoverLocalMCP } from '../../src/agent-core/mcp';

/** Actual bounded loopback server and production fetch, no mock transport.
 * Official MCP 2025-11-25 Streamable HTTP fixture, not AI inference or a real
 * tool. The server exposes one inert schema and rejects every tools/call.
 */
it('performs real session-bound initialize, initialized and list, ignores empty SSE prime, and never calls a tool',async()=>{
  const requests:Array<{path:string;method:string;id:unknown;headers:Record<string,unknown>;body:unknown}>=[];
  let stale=false;
  let staleMode=false;
  const fixture=createServer(async(req,res)=>{
    if(req.socket.remoteAddress!=='127.0.0.1' || req.method!=='POST' || req.headers.origin!==undefined) {
      res.writeHead(403).end();return;
    }
    let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>8192){res.writeHead(413).end();return;}}
    const body=JSON.parse(raw);
    requests.push({path:req.url!,method:body.method,id:body.id,body,
      headers:{accept:req.headers.accept,contentType:req.headers['content-type'],credential:!!(req.headers.authorization||req.headers.cookie),
        referrer:req.headers.referer,session:req.headers['mcp-session-id'],version:req.headers['mcp-protocol-version']}});
    if(req.url==='/redirect'){res.writeHead(307,{Location:'/must-not-reach'}).end();return;}
    if(req.url!=='/mcp'){res.writeHead(404).end();return;}
    if(body.method==='initialize'){
      if(staleMode)stale=true;
      res.writeHead(200,{'Content-Type':'application/json','MCP-Session-Id':'local-fixture-session'})
        .end(JSON.stringify({jsonrpc:'2.0',id:body.id,result:{protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'Local test fixture',version:'1'}}}));return;
    }
    if(req.headers['mcp-session-id']!=='local-fixture-session'||req.headers['mcp-protocol-version']!=='2025-11-25'){
      res.writeHead(400).end();return;
    }
    if(body.method==='notifications/initialized'){res.writeHead(202).end();return;}
    if(body.method==='tools/list'){
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      res.write('id: fixture-prime\r\ndata:\r\n\r\n');
      // Untrusted server-request/notification data remains inert. A different
      // response ID may not fulfill this request.
      res.write('data: '+JSON.stringify({jsonrpc:'2.0',method:'notifications/message',params:{level:'info',data:'fixture notice'}})+'\r\n\r\n');
      res.end('data: '+JSON.stringify({jsonrpc:'2.0',id:body.id,result:{tools:[
        {name:'sample_only',description:'Untrusted <b>metadata</b>',inputSchema:{type:'object',properties:{n:{$ref:'https://invalid.example/schema'}}}},
      ],nextCursor:'not-followed'}})+'\r\n\r\n');return;
    }
    res.writeHead(405).end();
  });
  await new Promise<void>(resolve=>fixture.listen(0,'127.0.0.1',resolve));
  const root='http://127.0.0.1:'+(fixture.address() as AddressInfo).port;
  try {
    const result=await discoverLocalMCP(root+'/mcp',undefined,()=>!stale);
    expect(result).toMatchObject({serverName:'Local test fixture',protocolVersion:'2025-11-25',advertisesTools:true,hasMoreTools:true,
      tools:[{name:'sample_only',description:'Untrusted <b>metadata</b>'}]});
    expect(result.tools[0].manual).toBeUndefined();
    expect(requests.map(x=>[x.path,x.method,x.id])).toEqual([
      ['/mcp','initialize',1],['/mcp','notifications/initialized',undefined],['/mcp','tools/list',2],
    ]);
    expect(requests[0].body).toEqual({jsonrpc:'2.0',method:'initialize',id:1,params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'Manus discovery',version:'0.1.0'}}});
    expect(requests[1].body).toEqual({jsonrpc:'2.0',method:'notifications/initialized'});
    expect(requests[2].body).toEqual({jsonrpc:'2.0',method:'tools/list',id:2,params:{}});
    for(const request of requests)expect(request.headers).toMatchObject({accept:'application/json, text/event-stream',contentType:'application/json',credential:false,referrer:undefined});
    expect(requests[0].headers).toMatchObject({session:undefined,version:undefined});
    for(const request of requests.slice(1))expect(request.headers).toMatchObject({session:'local-fixture-session',version:'2025-11-25'});
    await expect(discoverLocalMCP(root.replace('127.0.0.1','localhost')+'/mcp')).rejects.toThrow('Only loopback HTTP');
    expect(requests).toHaveLength(3);
    staleMode=true;
    await expect(discoverLocalMCP(root+'/mcp',undefined,()=>!stale)).rejects.toThrow('Saved MCP endpoints changed');
    expect(requests.slice(3).map(x=>x.method)).toEqual(['initialize']);
    await expect(discoverLocalMCP(root+'/redirect')).rejects.toThrow('Redirects are blocked.');
    expect(requests.map(x=>x.path)).toEqual(['/mcp','/mcp','/mcp','/mcp','/redirect']);
    expect(requests.some(x=>x.method==='tools/call'||x.path==='/must-not-reach')).toBe(false);
  } finally {fixture.closeAllConnections();await new Promise<void>(resolve=>fixture.close(()=>resolve()));}
});
