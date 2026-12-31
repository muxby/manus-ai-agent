// Real disposable loopback transport checks, no browser/model or fetch stubs.
// Run with Node 24+: node --test tests/integrations/selected-mcp-strict-metadata-http.mjs
import {createServer} from 'node:http';
import {registerHooks} from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';
registerHooks({resolve(spec,ctx,next){
  if(ctx.parentURL?.endsWith('/src/agent-core/mcp/MCPClient.ts')&&
    ['./ManualToolContract','../../lib/unambiguousLocalJson'].includes(spec))return next(spec+'.ts',ctx);
  return next(spec,ctx);
}});
const {discoverLocalMCP,executeManualMCP,executeSelectedLocalMCP,hasSelectedLocalMcpManifest,readEligibleManualMcpText}=await import('../../src/agent-core/mcp/MCPClient.ts');
const {manualManifest,prepareManualProposal}=await import('../../src/agent-core/mcp/ManualToolContract.ts');
const methods=['initialize','notifications/initialized','tools/list'];
const args={text:'one two three four'};
const info={name:'Disposable strict metadata fixture',version:'1'};
const tool={name:'count_words',description:'Count words from the provided text.',
  annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},
  inputSchema:{type:'object',additionalProperties:false,required:['text'],properties:{text:{type:'string',maxLength:40}}}};
const raw=(id,result)=>JSON.stringify({jsonrpc:'2.0',id,result});
async function fixture(t,initialMode='json'){
  let mode=initialMode,generation=0;
  const seen=[],calls=[],requests=[];
  const server=createServer(async(req,res)=>{
    if(req.method!=='POST'||req.url!=='/mcp'||req.headers.authorization||req.headers.cookie||req.headers.referer){res.writeHead(403).end();return;}
    const parts=[];for await(const p of req)parts.push(p);
    const rpc=JSON.parse(Buffer.concat(parts).toString());seen.push(rpc.method);
    requests.push({method:rpc.method,session:req.headers['mcp-session-id'],version:req.headers['mcp-protocol-version']});
    const reply=(result,phase,headers={})=>{
      let payload=raw(rpc.id,result);
      if(mode==='duplicate-init'&&phase==='init')payload=payload.replace('"name":"'+info.name+'"','"name":"Earlier name","name":"'+info.name+'"');
      if((mode==='duplicate-list'||mode==='sse-duplicate-list')&&phase==='list')payload=payload.replace('"readOnlyHint":true','"readOnlyHint":false,"readOnlyHint":true');
      if(mode==='duplicate-decoded-list'&&phase==='list')payload=payload.replace('"readOnlyHint":true','"readOnlyHint":false,"readOnlyH\\u0069nt":true');
      if(mode==='extended-list'&&phase==='list')payload=payload.replace('"jsonrpc":"2.0"','"jsonrpc":"2.0","ignoredExtra":true');
      if(mode==='non200-list'&&phase==='list'){res.writeHead(201,{'Content-Type':'application/json',...headers}).end(payload);return;}
      if((mode==='sse'||mode==='sse-duplicate-list'||mode==='sse-wrong-id')&&phase!=='call'){
        res.writeHead(200,{'Content-Type':'text/event-stream',...headers});
        // A legitimate empty prime and a nonmatching result are not a receipt.
        res.write('id: prime\r\ndata:\r\n\r\n');
        res.write('data: '+raw(99,{irrelevant:true})+'\n\n');
        res.write('data: '+JSON.stringify({jsonrpc:'2.0',method:'notifications/message',params:{level:'info',data:'untrusted fixture notification'}})+'\n\n');
        if(mode==='sse-wrong-id'&&phase==='list')res.end();
        else res.end('data: '+payload+'\r\n\r\n');
      }else res.writeHead(200,{'Content-Type':'application/json',...headers}).end(payload);
    };
    if(rpc.method==='initialize'){
      if(req.headers['mcp-session-id']||req.headers['mcp-protocol-version']){res.writeHead(400).end();return;}
      generation++;
      if(mode==='refuse-init'){res.writeHead(403).end();return;}
      reply({protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:mode==='changed-identity'?{...info,version:'2'}:info},'init',{'MCP-Session-Id':'fixture-'+generation});
    }else if(req.headers['mcp-session-id']!=='fixture-'+generation||req.headers['mcp-protocol-version']!=='2025-11-25')res.writeHead(400).end();
    else if(rpc.method==='notifications/initialized')res.writeHead(202).end();
    else if(rpc.method==='tools/list'){
      if(mode==='refuse-list'){res.writeHead(404).end();return;}
      const selected=mode==='changed-schema'?{...tool,inputSchema:{...tool.inputSchema,properties:{text:{type:'string',maxLength:20}}}}:tool;
      reply({tools:[selected]},'list');
    }else if(rpc.method==='tools/call'){
      calls.push(rpc.params);reply({content:[{type:'text',text:String(rpc.params.arguments.text.trim().split(/\s+/).length)}],isError:false},'call');
    }else res.writeHead(400).end();
  });
  await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
  t.after(()=>new Promise(r=>{server.close(r);server.closeAllConnections();}));
  return {url:'http://127.0.0.1:'+server.address().port+'/mcp',seen,calls,requests,setMode(next){mode=next;}};
}
const run=(proposal,live=()=>true)=>executeSelectedLocalMCP(proposal,new AbortController().signal,live);
async function prepare(f){
  const report=await discoverLocalMCP(f.url),manifest=report.tools[0].manual;
  assert.ok(manifest);assert.equal(manifest.toolName,tool.name);
  return prepareManualProposal(manifest,args);
}
for(const transport of ['json','sse'])test(`exact ${transport} discovery and recheck permit only one actual selected call; result receipt is exact`,async t=>{
  const f=await fixture(t,transport),p=await prepare(f);
  assert.deepEqual(f.seen,methods);assert.equal(hasSelectedLocalMcpManifest(p.manifest),true);
  assert.equal(hasSelectedLocalMcpManifest({...p.manifest}),false);
  const result=await run(p);assert.equal(readEligibleManualMcpText(p.manifest,result),'4');
  assert.deepEqual(f.seen,[...methods,...methods,'tools/call']);
  assert.deepEqual(f.calls,[{name:tool.name,arguments:args}]);
  assert.deepEqual(f.requests.filter(x=>x.method==='tools/call'),[{method:'tools/call',session:'fixture-2',version:'2025-11-25'}]);
  await assert.rejects(run(p),/already used/);await assert.rejects(executeManualMCP(p),/already used/);
  assert.equal(f.calls.length,1);
});
for(const mode of ['duplicate-init','duplicate-list','duplicate-decoded-list','sse-duplicate-list','extended-list','non200-list'])test(`${mode} discovery remains a legacy manual preview but cannot stage a selected call`,async t=>{
  const f=await fixture(t,mode),p=await prepare(f);
  assert.equal(hasSelectedLocalMcpManifest(p.manifest),false);
  await assert.rejects(run(p),/unambiguous/);
  assert.deepEqual(f.seen,methods);assert.deepEqual(f.calls,[]);
});
test('a constructed matching manifest has no authentic discovery receipt and no selected exchange',async t=>{
  const f=await fixture(t),m=manualManifest(f.url,'2025-11-25',info,{tools:[tool]},tool.name),p=prepareManualProposal(m,args);
  assert.equal(hasSelectedLocalMcpManifest(m),false);await assert.rejects(run(p),/unambiguous/);
  assert.deepEqual(f.seen,[]);assert.deepEqual(f.calls,[]);
});
for(const [mode,expected,pattern] of [
  ['duplicate-init',['initialize'],/initialization contract is ambiguous/],
  ['duplicate-list',methods,/tools contract is ambiguous/],
  ['duplicate-decoded-list',methods,/tools contract is ambiguous/],
  ['sse-duplicate-list',methods,/tools contract is ambiguous/],
  ['extended-list',methods,/tools contract is ambiguous/],
  ['non200-list',methods,/tools contract is ambiguous/],
  ['sse-wrong-id',methods,/event stream ended/],
  ['refuse-init',['initialize'],/denied discovery/],
  ['refuse-list',methods,/HTTP 404/],
  ['changed-identity',methods,/contract changed/],
  ['changed-schema',methods,/contract changed/],
])test(`fresh selected ${mode} refuses before tool dispatch and never retries`,async t=>{
  const f=await fixture(t),p=await prepare(f);assert.equal(hasSelectedLocalMcpManifest(p.manifest),true);
  f.setMode(mode);await assert.rejects(run(p),pattern);
  assert.deepEqual(f.seen,[...methods,...expected]);assert.deepEqual(f.calls,[]);
  await assert.rejects(run(p),/already used/);await assert.rejects(executeManualMCP(p),/already used/);
  assert.deepEqual(f.seen,[...methods,...expected]);assert.deepEqual(f.calls,[]);
});
test('legacy manual behavior remains unchanged for the inherited ambiguous effective schema',async t=>{
  const f=await fixture(t),p=await prepare(f);f.setMode('duplicate-list');
  assert.equal(readEligibleManualMcpText(p.manifest,await executeManualMCP(p,undefined,()=>true)),'4');
  assert.deepEqual(f.seen,[...methods,...methods,'tools/call']);assert.equal(f.calls.length,1);
});
test('a retired selected source does not open a fresh session',async t=>{
  const f=await fixture(t),p=await prepare(f);await assert.rejects(run(p,()=>false),/owner changed/);
  assert.deepEqual(f.seen,methods);assert.deepEqual(f.calls,[]);
});
