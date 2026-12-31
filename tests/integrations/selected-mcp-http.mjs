// Node 24+ dependency-free wire check. No Playwright routes, fetch stubs or model.
// Run: node --test tests/integrations/selected-mcp-http.mjs
import {createServer} from 'node:http';
import {registerHooks} from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

// Product TypeScript uses bundler-relative specifiers; resolve only its two
// known extensionless edges in this test process. Never used by the app.
registerHooks({resolve(spec,ctx,next){
  if(ctx.parentURL?.endsWith('/src/agent-core/mcp/MCPClient.ts')&&
    ['./ManualToolContract','../../lib/unambiguousLocalJson'].includes(spec))return next(spec+'.ts',ctx);
  return next(spec,ctx);
}});
const {discoverLocalMCP,executeManualMCP,readEligibleManualMcpText}=await import('../../src/agent-core/mcp/MCPClient.ts');
const {prepareManualProposal}=await import('../../src/agent-core/mcp/ManualToolContract.ts');

async function fixture(t) {
  const seen=[],calls=[];
  let schemaMax=40,hold=false,clientClosed=()=>{},arrive=()=>{};
  const arrival=new Promise(resolve=>{arrive=resolve;});
  const closed=new Promise(resolve=>{clientClosed=resolve;});
  const sessions=new Set();
  const http=createServer(async(req,res)=>{
    if(req.method!=='POST'||req.url!=='/mcp'||req.headers.authorization||req.headers.cookie){res.writeHead(403).end();return;}
    const parts=[];for await(const p of req)parts.push(p);
    const rpc=JSON.parse(Buffer.concat(parts).toString());
    seen.push(rpc.method);
    const send=(obj,more={})=>{res.writeHead(200,{'Content-Type':'application/json',...more});res.end(JSON.stringify({jsonrpc:'2.0',id:rpc.id,result:obj}));};
    if(rpc.method==='initialize'){
      const sid='loopback-'+(sessions.size+1);sessions.add(sid);
      send({protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'Disposable text tool',version:'1'}},{'MCP-Session-Id':sid});
    }else if(!sessions.has(req.headers['mcp-session-id'])||req.headers['mcp-protocol-version']!=='2025-11-25'){
      res.writeHead(400).end();
    }else if(rpc.method==='notifications/initialized')res.writeHead(202).end();
    else if(rpc.method==='tools/list')send({tools:[{name:'count_words',description:'Count words in the given text.',
      annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},
      inputSchema:{type:'object',additionalProperties:false,required:['text'],properties:{text:{type:'string',maxLength:schemaMax}}}}]});
    else if(rpc.method==='tools/call'){
      calls.push(rpc.params);arrive();
      if(hold){res.once('close',clientClosed);return;}
      const words=rpc.params.arguments.text.trim().split(/\s+/).filter(Boolean);
      send({content:[{type:'text',text:String(words.length)}],isError:false});
    }else res.writeHead(400).end();
  });
  await new Promise((ok,bad)=>{http.once('error',bad);http.listen(0,'127.0.0.1',ok);});
  t.after(()=>new Promise(ok=>{http.close(ok);http.closeAllConnections();}));
  const url='http://127.0.0.1:'+http.address().port+'/mcp';
  return {url,seen,calls,arrival,closed,changeSchema(){schemaMax=20;},hold(){hold=true;}};
}
const methods=['initialize','notifications/initialized','tools/list'];
async function prepare(f){
  const d=await discoverLocalMCP(f.url);
  assert.equal(d.tools[0].name,'count_words');
  const manifest=d.tools[0].manual;assert.ok(manifest);
  return prepareManualProposal(manifest,{text:'one two three four'});
}
test('real loopback MCP negotiates, lists, revalidates and dispatches one exact read-only tool; only real result is eligible',async t=>{
  const f=await fixture(t),p=await prepare(f);
  assert.deepEqual(f.seen,methods);
  const result=await executeManualMCP(p,new AbortController().signal,()=>true);
  assert.deepEqual(f.seen,[...methods,...methods,'tools/call']);
  assert.deepEqual(f.calls,[{name:'count_words',arguments:{text:'one two three four'}}]);
  assert.equal(readEligibleManualMcpText(p.manifest,result),'4');
  assert.equal(readEligibleManualMcpText(p.manifest,{...result}),undefined);
  await assert.rejects(executeManualMCP(p),/already used/);
  assert.equal(f.calls.length,1);
});
test('real loopback MCP refuses changed schema and revoked selection without calling the tool',async t=>{
  const f=await fixture(t),p=await prepare(f);f.changeSchema();
  await assert.rejects(executeManualMCP(p,undefined,()=>true),/contract changed/);
  assert.equal(f.calls.length,0);assert.deepEqual(f.seen,[...methods,...methods]);
  const next=await prepare(f);
  await assert.rejects(executeManualMCP(next,undefined,()=>false),/owner changed/);
  assert.deepEqual(f.seen,[...methods,...methods,...methods]);
});
test('cancellation after actual dispatch closes client transport, returns no result and never retries', {timeout:5000}, async t=>{
  const f=await fixture(t),p=await prepare(f);f.hold();
  const ctrl=new AbortController();
  const pending=assert.rejects(executeManualMCP(p,ctrl.signal,()=>true),/server may already have run the call; no retry/);
  await f.arrival;ctrl.abort();await pending;await f.closed;
  assert.equal(f.calls.length,1);
  await assert.rejects(executeManualMCP(p),/already used/);
});
