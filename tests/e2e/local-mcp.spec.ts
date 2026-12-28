import {clickExposedMcpAction} from './fixtures/mcp-action';
import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

test('MCP Settings saves locally, discovers real metadata on explicit click, and never runs tools', async ({page}) => {
  const app = new URL(process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000');
  const posts: Array<{path:string; method:string; credential:boolean; session: unknown; protocol: unknown}> = [];
  const fixture = createServer(async (req,res) => {
    if (req.headers.origin !== app.origin) return res.writeHead(403).end();
    res.setHeader('Access-Control-Allow-Origin', app.origin);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, MCP-Session-Id, MCP-Protocol-Version');
    res.setHeader('Access-Control-Expose-Headers', 'MCP-Session-Id');
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    if (req.method !== 'POST') return res.writeHead(405).end();
    let raw = ''; for await (const chunk of req) raw += chunk;
    const rpc = JSON.parse(raw);
    posts.push({path:req.url!, method:rpc.method, credential:!!(req.headers.authorization || req.headers.cookie),
      session:req.headers['mcp-session-id'], protocol:req.headers['mcp-protocol-version']});
    if (req.url === '/denied') return res.writeHead(401).end();
    if (req.url === '/redirect') return res.writeHead(307,{Location:'/must-not-reach'}).end();
    if (req.url !== '/mcp') return res.writeHead(404).end();
    if (rpc.method === 'initialize') {
      return res.writeHead(200, {'Content-Type':'application/json','MCP-Session-Id':'fixture-local-only'})
        .end(JSON.stringify({jsonrpc:'2.0',id:rpc.id,result:{
          protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'Garden fixture',version:'1.0'},
        }}));
    }
    if (req.headers['mcp-session-id'] !== 'fixture-local-only' || req.headers['mcp-protocol-version'] !== '2025-11-25') {
      return res.writeHead(400).end();
    }
    if (rpc.method === 'notifications/initialized') return res.writeHead(202).end();
    if (rpc.method === 'tools/list') {
      res.setHeader('Content-Type','text/event-stream');
      res.write('id: prime-initialize-1\r\ndata:\r\n\r\n');
      // Included solely as a standard, benign server notification. The client never sends a reply.
      res.write('data: '+JSON.stringify({jsonrpc:'2.0',method:'notifications/message',params:{level:'info',data:'Started'}})+'\r\n\r');
      await new Promise(resolve=>setTimeout(resolve,15));
      res.end('\ndata: '+JSON.stringify({jsonrpc:'2.0',id:rpc.id,result:{tools:[
        {name:'list_flowers',description:'Lists sample flower names.',
          inputSchema:{type:'object',properties:{max:{$ref:'https://schema.invalid/max.json',description:'<b>Maximum</b>'}}},
          outputSchema:{type:'object',properties:{count:{type:'integer'}}}},
        {name:'list_large',inputSchema:{type:'object',description:'x'.repeat(8*1024)}},
      ], nextCursor:'unused-preview-cursor'}})+'\r\n\r\n');
      return;
    }
    return res.writeHead(405).end();
  });
  await new Promise<void>(resolve => fixture.listen(0,'127.0.0.1',resolve));
  const endpoint = 'http://127.0.0.1:'+(fixture.address() as AddressInfo).port;
  const external: string[] = [];
  await page.route('**/*', route => {
    const origin=new URL(route.request().url()).origin;
    if (origin === app.origin || origin === endpoint) return route.continue();
    external.push(origin);
    return route.abort();
  });
  const settings = async () => {
    await page.getByRole('button',{name:'Application settings'}).click();
    await page.getByRole('button',{name:'MCP Servers',exact:true}).click();
  };
  const add = async (label: string, url: string) => {
    await page.getByRole('button',{name:'Add MCP endpoint'}).click();
    await page.getByLabel('Server label').fill(label);
    await page.getByLabel('Local MCP endpoint').fill(url);
    await page.getByRole('button',{name:'Save MCP endpoint'}).click();
  };
  try {
    await page.goto(app.href);
    await page.getByRole('button',{name:'Skip Setup'}).click();
    await settings();
    await expect(page.getByText('No MCP servers configured.')).toBeVisible();
    await add('Blocked remote','https://other-service.invalid/mcp');
    await expect(page.getByRole('alert')).toContainText('Only loopback HTTP');
    await page.getByRole('button',{name:'Cancel',exact:true}).click();
    await add('Garden',endpoint+'/mcp');
    await expect(page.getByText('Not checked in this view.')).toBeVisible();
    await page.reload();
    await settings();
    await expect(page.getByText(endpoint+'/mcp')).toBeVisible();
    expect(posts).toEqual([]);
    await clickExposedMcpAction(page,page.getByRole('button',{name:'Test and discover Garden'}));
    await expect(page.getByText('list_flowers',{exact:true})).toBeVisible();
    await expect(page.getByText('No tools were run or added to the agent.')).toBeVisible();
    await expect(page.getByText(/Manual-call eligibility requires a complete, unambiguous tool list/)).toBeVisible();
    await expect(page.getByText(/These claims do not guarantee how a tool behaves/)).toBeVisible();
    const schemas = page.getByRole('listitem').filter({has:page.getByText('list_flowers',{exact:true})}).last();
    await expect(schemas.getByText('Inspection only.',{exact:true})).toBeVisible();
    await expect(schemas.getByText(/This reported contract is outside the supported manual-call subset/)).toBeVisible();
    await expect(schemas.getByRole('button',{name:'Prepare manual call'})).toHaveCount(0);
    await expect(schemas.locator('pre').first()).toBeHidden();
    await schemas.getByText('Inspect schemas',{exact:true}).click();
    await expect(schemas.getByText('Schema references are not loaded.',{exact:false})).toBeVisible();
    await expect(schemas.locator('pre').nth(0)).toContainText('https://schema.invalid/max.json');
    await expect(schemas.locator('pre').nth(0)).toContainText('<b>Maximum</b>');
    await expect(schemas.locator('pre a, pre b')).toHaveCount(0);
    await expect(schemas.locator('pre').nth(1)).toContainText('"type": "integer"');
    const large = page.getByRole('listitem').filter({has:page.getByText('list_large',{exact:true})}).last();
    await expect(large.getByText('Inspection only.',{exact:true})).toBeVisible();
    await expect(large.getByRole('button',{name:'Prepare manual call'})).toHaveCount(0);
    await large.getByText('Inspect schemas',{exact:true}).click();
    await expect(large.getByText('Schema is too large or deeply nested to preview.')).toBeVisible();
    await expect(large.getByText('Not advertised by the server.')).toBeVisible();
    expect(posts).toEqual([
      {path:'/mcp',method:'initialize',credential:false,session:undefined,protocol:undefined},
      {path:'/mcp',method:'notifications/initialized',credential:false,session:'fixture-local-only',protocol:'2025-11-25'},
      {path:'/mcp',method:'tools/list',credential:false,session:'fixture-local-only',protocol:'2025-11-25'},
    ]);
    await add('Denied',endpoint+'/denied');
    await clickExposedMcpAction(page,page.getByRole('button',{name:'Test and discover Denied'}));
    await expect(page.getByRole('status').filter({hasText:'The server denied discovery'})).toBeVisible();
    await add('Redirect',endpoint+'/redirect');
    await clickExposedMcpAction(page,page.getByRole('button',{name:'Test and discover Redirect'}));
    await expect(page.getByRole('status').filter({hasText:'Redirects are blocked.'})).toBeVisible();
    expect(posts.map(p=>p.path)).toEqual(['/mcp','/mcp','/mcp','/denied','/redirect']);
    await page.getByRole('button',{name:'Remove Garden'}).click();
    await expect(page.getByText('Garden',{exact:true})).toHaveCount(0);
    expect(external).toEqual([]);
  } finally {
    fixture.closeAllConnections();
    await new Promise<void>(resolve => fixture.close(() => resolve()));
  }
});

test('MCP metadata refuses stale saves and unreadable storage without contacting any endpoint', async ({page}) => {
  const app=new URL(process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000');
  const requests:string[]=[];
  await page.route('**/*',route=>{
    const req=route.request();
    if(req.method()==='POST'||new URL(req.url()).origin!==app.origin){requests.push(req.url());return route.abort();}
    return route.continue();
  });
  const key='manus-local-mcp-v1';
  const original=JSON.stringify([{name:'Original',endpoint:'http://127.0.0.1:8765/mcp'}]);
  const other=[{name:'Other',endpoint:'http://127.0.0.1:8766/mcp'}];
  const corrupt='{"version":2,"private":"private-metadata-canary"}';
  await page.goto(app.href);
  await page.getByRole('button',{name:'Skip Setup'}).click();
  await page.evaluate(({key,original})=>localStorage.setItem(key,original),{key,original});
  await page.getByRole('button',{name:'Application settings'}).click();
  await page.getByRole('button',{name:'MCP Servers',exact:true}).click();
  await expect(page.getByText('Original',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Add MCP endpoint'}).click();
  await page.getByLabel('Server label').fill('New metadata');
  await page.getByLabel('Local MCP endpoint').fill('http://127.0.0.1:8767/mcp');
  const replacement=JSON.stringify(other);
  // A same-window write does not generate a storage event.
  await page.evaluate(({key,replacement})=>localStorage.setItem(key,replacement),{key,replacement});
  await page.getByRole('button',{name:'Save MCP endpoint'}).click();
  await expect(page.getByRole('alert')).toContainText('Saved MCP endpoints changed');
  await expect(page.getByText('Original',{exact:true})).toHaveCount(0);
  await expect(page.getByText('Other',{exact:true})).toBeVisible();
  expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe(replacement);
  await expect(page.getByLabel('Server label')).toHaveValue('New metadata');
  await page.getByRole('button',{name:'Save MCP endpoint'}).click();
  await expect(page.getByText('New metadata',{exact:true})).toBeVisible();
  expect(JSON.parse((await page.evaluate(key=>localStorage.getItem(key),key))!)).toEqual([...other,{name:'New metadata',endpoint:'http://127.0.0.1:8767/mcp'}]);

  await page.evaluate(({key,corrupt})=>localStorage.setItem(key,corrupt),{key,corrupt});
  await page.getByRole('button',{name:'Remove Other',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('Saved MCP endpoints could not be read');
  await expect(page.getByText('No MCP servers configured.',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Add MCP endpoint'})).toBeDisabled();
  expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe(corrupt);
  await expect(page.getByText('private-metadata-canary',{exact:false})).toHaveCount(0);
  await page.reload();
  await page.getByRole('button',{name:'Application settings'}).click();
  await page.getByRole('button',{name:'MCP Servers',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('Saved MCP endpoints could not be read');
  await expect(page.getByRole('button',{name:'Add MCP endpoint'})).toBeDisabled();
  expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe(corrupt);
  // Explicit local read-only recovery after a compatible list is restored.
  const reload=page.getByRole('button',{name:'Reload saved endpoints',exact:true});
  await reload.click();
  await expect(page.getByRole('alert')).toContainText('Saved MCP endpoints could not be read');
  expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe(corrupt);
  await page.evaluate(({key,replacement})=>localStorage.setItem(key,replacement),{key,replacement});
  await reload.click();
  await expect(page.getByText('Other',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Add MCP endpoint'})).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe(replacement);
  expect(requests).toEqual([]);
});


test('MCP discovery blocks legacy and stale same-view selections before subsequent local requests',async({page})=>{
  const app=new URL(process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000');
  const methods:string[]=[];
  let release:()=>void=()=>{};const paused=new Promise<void>(resolve=>{release=resolve;});
  const fixture=createServer(async(req,res)=>{
    if(req.headers.origin!==app.origin)return res.writeHead(403).end();
    res.setHeader('Access-Control-Allow-Origin',app.origin);
    res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers','Content-Type, MCP-Session-Id, MCP-Protocol-Version');
    if(req.method==='OPTIONS')return res.writeHead(204).end();
    if(req.method!=='POST')return res.writeHead(405).end();
    let raw='';for await(const chunk of req)raw+=chunk;
    const rpc=JSON.parse(raw);methods.push(rpc.method);
    if(rpc.method!=='initialize')return res.writeHead(405).end();
    await paused;
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({jsonrpc:'2.0',id:rpc.id,result:{
      protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'Local fixture',version:'1'},
    }}));
  });
  await new Promise<void>(resolve=>fixture.listen(0,'127.0.0.1',resolve));
  const port=(fixture.address() as AddressInfo).port;
  const endpoint=`http://127.0.0.1:${port}`;
  const key='manus-local-mcp-v1';
  const legacy={name:'Legacy',endpoint:`http://localhost:${port}/mcp`};
  const first={name:'Initial choice',endpoint:endpoint+'/mcp'};
  const next={name:'Fresh choice',endpoint:endpoint+'/next'};
  const blocked:string[]=[];
  await page.route('**/*',route=>{
    const origin=new URL(route.request().url()).origin;
    if(origin===app.origin||origin===endpoint)return route.continue();
    blocked.push(origin);return route.abort();
  });
  try{
    await page.goto(app.href);await page.getByRole('button',{name:'Skip Setup'}).click();
    await page.evaluate(({key,rows})=>localStorage.setItem(key,JSON.stringify(rows)),{key,rows:[legacy,first]});
    await page.getByRole('button',{name:'Application settings'}).click();
    await page.getByRole('button',{name:'MCP Servers',exact:true}).click();
    await expect(page.getByRole('button',{name:'Test and discover Legacy'})).toBeDisabled();
    await expect(page.getByText('Saved legacy endpoint.',{exact:false})).toBeVisible();
    expect(methods).toEqual([]);
    // Change the list in the same renderer. No storage event is delivered.
    await page.evaluate(({key,rows})=>localStorage.setItem(key,JSON.stringify(rows)),{key,rows:[legacy,next]});
    await clickExposedMcpAction(page,page.getByRole('button',{name:'Test and discover Initial choice'}),'stale-inventory');
    await expect(page.getByRole('alert')).toContainText('Saved MCP endpoints changed');
    await expect(page.getByRole('button',{name:'Test and discover Initial choice'})).toHaveCount(0);
    expect(methods).toEqual([]);
    await clickExposedMcpAction(page,page.getByRole('button',{name:'Test and discover Fresh choice'}));
    await expect.poll(()=>methods).toEqual(['initialize']);
    await page.evaluate(({key,rows})=>localStorage.setItem(key,JSON.stringify(rows)),{key,rows:[legacy]});
    release();
    await expect(page.getByRole('button',{name:'Test and discover Fresh choice'})).toHaveCount(0);
    await expect(page.getByRole('alert')).toContainText('Saved MCP endpoints changed');
    await expect(page.getByText('Discovery succeeded:',{exact:false})).toHaveCount(0);
    expect(methods).toEqual(['initialize']);
    await page.getByRole('button',{name:'Remove Legacy'}).click();
    await expect(page.getByText('No MCP servers configured.')).toBeVisible();
    expect(blocked).toEqual([]);
  } finally {release();fixture.closeAllConnections();await new Promise<void>(resolve=>fixture.close(()=>resolve()));}
});

test('cancelling the exact local MCP discovery reports cancellation and rejects its late reply until a fresh explicit check', async ({page}) => {
  const app = new URL(process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000');
  const recorded: Array<{method:string;attempt:number;credential:boolean}> = [];
  let attempt = 0, lateHandlerSettled = false;
  let releaseLate: () => void = () => {}, releaseFresh: () => void = () => {};
  const late = new Promise<void>(resolve => { releaseLate = resolve; });
  const fresh = new Promise<void>(resolve => { releaseFresh = resolve; });
  const fixture = createServer(async (req,res) => {
    if (req.headers.origin !== app.origin) return res.writeHead(403).end();
    res.setHeader('Access-Control-Allow-Origin',app.origin);
    res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers','Content-Type, MCP-Session-Id, MCP-Protocol-Version');
    res.setHeader('Access-Control-Expose-Headers','MCP-Session-Id');
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    if (req.method !== 'POST' || req.url !== '/mcp') return res.writeHead(405).end();
    let raw = ''; for await (const chunk of req) raw += chunk;
    const rpc = JSON.parse(raw);
    const current = rpc.method === 'initialize' ? ++attempt : Number(String(req.headers['mcp-session-id']).replace('cancel-discovery-fixture-',''));
    recorded.push({method:rpc.method,attempt:current,credential:!!(req.headers.authorization || req.headers.cookie)});
    const reply = (value:unknown) => res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({jsonrpc:'2.0',id:rpc.id,result:value}));
    if (rpc.method === 'initialize') {
      if (current === 2) {
        await late;
        lateHandlerSettled = true;
        // An aborted genuine HTTP request may have closed its response. In
        // either case release this old handler before the explicit retry.
        if (res.destroyed) return;
      } else if (current === 3) {
        await fresh;
        if (res.destroyed) return;
      }
      res.setHeader('MCP-Session-Id','cancel-discovery-fixture-'+current);
      return reply({protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'Cancellation fixture',version:'1'}});
    }
    if (![1,2,3].includes(current) || req.headers['mcp-protocol-version'] !== '2025-11-25') return res.writeHead(400).end();
    if (rpc.method === 'notifications/initialized') return res.writeHead(202).end();
    if (rpc.method === 'tools/list') return reply({tools:[{
      name:current===1?'previous_fixture_tool':current===2?'cancelled_fixture_tool':'fresh_fixture_tool',
      annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},
      inputSchema:{type:'object',properties:{text:{type:'string',maxLength:60}},required:['text'],additionalProperties:false},
    }]});
    // In particular, no actual tool call is allowed by this fixture.
    return res.writeHead(405).end();
  });
  await new Promise<void>(resolve=>fixture.listen(0,'127.0.0.1',resolve));
  const endpoint = 'http://127.0.0.1:'+(fixture.address() as AddressInfo).port+'/mcp';
  const blocked: string[] = [];
  await page.route('**/*',route=>{
    const request=route.request();
    const target=new URL(request.url());
    if (target.origin===app.origin && ['GET','HEAD'].includes(request.method()) && !/^\/api(?:\/|$)/.test(target.pathname)) return route.continue();
    if (target.href===endpoint && ['OPTIONS','POST'].includes(request.method())) return route.continue();
    blocked.push(request.method()+' '+target.origin);return route.abort();
  });
  const localRecords=()=>page.evaluate(()=>({
    metadata:localStorage.getItem('manus-local-mcp-v1'),
    drafts:Object.entries(localStorage).filter(([key])=>key.startsWith('manus-composer-draft-v2:')).sort(([a],[b])=>a.localeCompare(b)),
  }));
  const sequence=(number:number)=>['initialize','notifications/initialized','tools/list'].map(method=>({method,attempt:number,credential:false}));
  const held={method:'initialize',attempt:2,credential:false};
  const retryStarted={method:'initialize',attempt:3,credential:false};
  const cancelled='Discovery cancelled locally. No current report. Test again to check the endpoint.';
  try {
    await page.goto(app.href);
    await page.getByRole('button',{name:'Skip Setup'}).click();
    const editor = page.getByPlaceholder('Describe your next objective...');
    await editor.fill('composer-draft-cancellation-fixture');
    await expect(editor).toHaveValue('composer-draft-cancellation-fixture');
    await page.getByRole('button',{name:'Application settings'}).click();
    await page.getByRole('button',{name:'MCP Servers',exact:true}).click();
    await page.getByRole('button',{name:'Add MCP endpoint'}).click();
    await page.getByLabel('Server label').fill('Cancellation test');
    await page.getByLabel('Local MCP endpoint').fill(endpoint);
    await page.getByRole('button',{name:'Save MCP endpoint'}).click();
    const before=await localRecords();
    expect(JSON.parse(before.metadata!)).toEqual([{name:'Cancellation test',endpoint}]);
    expect(before.drafts.some(([,value])=>value==='composer-draft-cancellation-fixture')).toBe(true);
    const discover=page.getByRole('button',{name:'Test and discover Cancellation test'});
    const panel=page.getByRole('group',{name:'Manual local MCP tool'});
    const prepare=page.getByRole('button',{name:'Prepare manual call',exact:true});
    await clickExposedMcpAction(page,discover);
    await expect(page.getByText('previous_fixture_tool',{exact:true})).toBeVisible();
    await expect(prepare).toBeEnabled();
    await clickExposedMcpAction(page,prepare);
    await expect(panel).toBeVisible();
    expect(recorded).toEqual(sequence(1));

    // Refresh drops the old report and manual selection, then genuinely
    // contacts the server and waits for the second initialize response.
    await clickExposedMcpAction(page,discover);
    await expect.poll(()=>recorded).toEqual([...sequence(1),held]);
    await expect(page.getByRole('status').filter({hasText:'Checking local endpoint…'})).toBeVisible();
    await expect(panel).toHaveCount(0);
    await expect(page.getByText('previous_fixture_tool',{exact:true})).toHaveCount(0);
    await page.getByRole('button',{name:'Cancel discovery',exact:true}).click();
    await expect(page.getByRole('status').filter({hasText:cancelled})).toHaveText(cancelled);
    await expect(discover).toBeEnabled();
    await expect(page.getByRole('button',{name:'Cancel discovery',exact:true})).toHaveCount(0);
    await expect(page.getByRole('status').filter({hasText:'Not checked in this view.'})).toHaveCount(0);
    await expect(prepare).toHaveCount(0);
    await expect(page.getByText('Inspect schemas',{exact:true})).toHaveCount(0);
    await expect(panel).toHaveCount(0);
    expect(recorded).toEqual([...sequence(1),held]);
    expect(await localRecords()).toEqual(before);

    // A fresh explicit action alone can replace the cancellation status.
    // Hold its initialize while releasing the retired attempt, so even a
    // delayed old handler cannot publish a report or clear the newer lease.
    await clickExposedMcpAction(page,discover);
    await expect.poll(()=>recorded).toEqual([...sequence(1),held,retryStarted]);
    await expect(page.getByRole('status').filter({hasText:'Checking local endpoint…'})).toBeVisible();
    releaseLate();
    await expect.poll(()=>lateHandlerSettled).toBe(true);
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await expect(page.getByRole('status').filter({hasText:'Checking local endpoint…'})).toBeVisible();
    await expect(page.getByRole('button',{name:'Cancel discovery',exact:true})).toBeVisible();
    await expect(discover).toBeDisabled();
    await expect(page.getByText('cancelled_fixture_tool',{exact:true})).toHaveCount(0);
    await expect(prepare).toHaveCount(0);
    expect(recorded).toEqual([...sequence(1),held,retryStarted]);
    expect(await localRecords()).toEqual(before);
    releaseFresh();
    // Completed retry provides a request barrier for the old delayed reply.
    await expect(page.getByText('fresh_fixture_tool',{exact:true})).toBeVisible();
    await expect(page.getByRole('status').filter({hasText:'Discovery succeeded:'})).toHaveText('Discovery succeeded: 1 tool(s) shown.');
    await expect(page.getByText(cancelled,{exact:true})).toHaveCount(0);
    await expect(page.getByText('previous_fixture_tool',{exact:true})).toHaveCount(0);
    await expect(page.getByText('cancelled_fixture_tool',{exact:true})).toHaveCount(0);
    await expect(prepare).toBeEnabled();
    await expect(panel).toHaveCount(0);
    expect(recorded).toEqual([...sequence(1),held,...sequence(3)]);
    expect(await localRecords()).toEqual(before);
    await page.getByRole('button',{name:'Back to workspace'}).click();
    await expect(editor).toHaveValue('composer-draft-cancellation-fixture');
    expect(blocked).toEqual([]);
  } finally {
    releaseLate();releaseFresh();fixture.closeAllConnections();
    await new Promise<void>(resolve=>fixture.close(()=>resolve()));
  }
});

const endpointTransferKey='manus-local-mcp-v1';
const backupEndpoint=(entries:unknown[])=>JSON.stringify({format:'manus-local-mcp-endpoints',version:1,entries});
const endpointA={name:'Notes fixture',endpoint:'http://127.0.0.1:8765/mcp'};
const endpointB={name:'Local tools fixture',endpoint:'http://[::1]:8766/tools'};
async function openEndpointTransferFixture(page:import('@playwright/test').Page,entries:unknown[]=[endpointA]){
  const app=new URL(process.env.MANUS_TEST_BASE_URL||'http://localhost:3000'),requests:string[]=[];
  await page.route('**/*',route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin===app.origin&&['GET','HEAD'].includes(req.method())&&!/^\/api(?:\/|$)/.test(u.pathname))return route.continue();
    requests.push(req.method()+' '+u.origin+u.pathname);return route.abort();
  });
  await page.goto(app.href);await page.getByRole('button',{name:'Skip Setup'}).click();
  await page.evaluate(({key,entries})=>{
    localStorage.setItem(key,JSON.stringify(entries));localStorage.setItem('unrelated-transfer-fixture','NOT-ENDPOINT-METADATA');
  },{key:endpointTransferKey,entries});
  await page.getByRole('button',{name:'Application settings'}).click();
  await page.getByRole('button',{name:'MCP Servers',exact:true}).click();
  const opener=page.getByRole('button',{name:'Transfer MCP endpoints',exact:true});
  const panel=page.getByRole('region',{name:'MCP endpoint inventory transfer',exact:true});
  const stored=()=>page.evaluate(key=>localStorage.getItem(key),endpointTransferKey);
  await opener.click();await expect(panel).toBeVisible();
  return {opener,panel,stored,requests};
}
test('MCP endpoint transfer is explicit reviewed text only; exact backup and merge save new loopback metadata without network',async({page})=>{
  const {opener,panel,stored,requests}=await openEndpointTransferFixture(page);
  const before=await stored();const backup=panel.getByLabel('Endpoint backup JSON',{exact:true});
  await expect(backup).toHaveCount(0);
  const exportButton=panel.getByRole('button',{name:'Review endpoint backup JSON',exact:true});
  await exportButton.evaluate(el=>(el as HTMLButtonElement).click());await expect(backup).toHaveCount(0);
  await exportButton.click();await expect(backup).not.toBeEditable();
  const text=await backup.inputValue();expect(JSON.parse(text)).toEqual(JSON.parse(backupEndpoint([endpointA])));
  expect(text).not.toContain('NOT-ENDPOINT-METADATA');expect(await stored()).toBe(before);
  await panel.getByRole('button',{name:'Select backup JSON to copy'}).click();
  expect(await backup.evaluate(el=>[(el as HTMLTextAreaElement).selectionStart,(el as HTMLTextAreaElement).selectionEnd])).toEqual([0,text.length]);
  await expect(panel.locator('input[type="file"]')).toHaveCount(0);
  await panel.getByRole('button',{name:'Import endpoints JSON',exact:true}).click();
  const source=panel.getByLabel('Paste endpoint backup JSON');
  const review=panel.getByRole('button',{name:'Review endpoint import'});
  const confirm=panel.getByRole('button',{name:'Add new MCP endpoints',exact:true});
  await source.fill(backupEndpoint([endpointA,endpointB]));
  await review.evaluate(el=>(el as HTMLButtonElement).click());await expect(confirm).toHaveCount(0);
  await review.click();
  await expect(panel.getByLabel('Exact endpoint merge preview')).toBeVisible();
  expect(JSON.parse((await panel.getByLabel('Exact endpoint merge preview').textContent())!)).toEqual({additions:[endpointB],identical:[endpointA]});
  expect(await stored()).toBe(before);
  await confirm.evaluate(el=>(el as HTMLButtonElement).click());await expect(confirm).toBeVisible();expect(await stored()).toBe(before);
  await confirm.click();await expect(panel).toHaveCount(0);
  expect(JSON.parse((await stored())!)).toEqual([endpointA,endpointB]);
  await expect(page.getByText('Local tools fixture',{exact:true})).toBeVisible();
  await expect(page.getByText('Added 1 new local MCP endpoint(s). No server was contacted.',{exact:true})).toBeVisible();
  expect(requests).toEqual([]);
  await opener.click();await exportButton.click();
  expect(JSON.parse(await backup.inputValue())).toEqual(JSON.parse(backupEndpoint([endpointA,endpointB])));
  expect(requests).toEqual([]);
});

test('MCP transfer refuses bad metadata, changed review/storage and retired Settings owner, preserving saved endpoint inventory',async({page})=>{
  const legacy={name:'Saved legacy fixture',endpoint:'http://localhost:8764/mcp'};
  const {opener,panel,stored,requests}=await openEndpointTransferFixture(page,[legacy,endpointA]);
  const before=await stored();
  await panel.getByRole('button',{name:'Review endpoint backup JSON'}).click();await expect(panel.getByRole('alert')).toContainText('legacy or unsupported');
  await expect(panel.getByLabel('Endpoint backup JSON')).toHaveCount(0);expect(await stored()).toBe(before);
  await panel.getByRole('button',{name:'Import endpoints JSON'}).click();
  const source=panel.getByLabel('Paste endpoint backup JSON'),review=panel.getByRole('button',{name:'Review endpoint import'});
  const confirm=panel.getByRole('button',{name:'Add new MCP endpoints',exact:true});
  const preview=panel.getByLabel('Exact endpoint merge preview');
  for(const raw of [backupEndpoint([legacy]),backupEndpoint([{...endpointB,description:'Unexpected extra field'}]),backupEndpoint([endpointB,endpointB])]){
    await source.fill(raw);await review.click();await expect(panel.getByRole('alert')).toBeVisible();
    await expect(confirm).toHaveCount(0);expect(await stored()).toBe(before);
  }
  const valid=backupEndpoint([endpointB]);await source.fill(valid);await review.click();await expect(confirm).toBeEnabled();
  await source.fill('x'.repeat(20*1024+1));
  await expect(panel.getByRole('alert')).toContainText('20 KiB');
  await expect(confirm).toHaveCount(0);await expect(review).toBeDisabled();expect(await stored()).toBe(before);
  await source.fill(valid+' ');await expect(review).toBeEnabled();await expect(confirm).toHaveCount(0);expect(await stored()).toBe(before);
  await source.fill(valid);await review.click();await expect(preview).toBeVisible();
  await preview.evaluate(el=>{el.textContent='Changed preview';});
  await confirm.click();await expect(panel.getByRole('alert')).toContainText('transfer or saved inventory changed');expect(await stored()).toBe(before);
  // The final raw storage read can reenter the host. Changing either
  // visible receipt at that boundary must prevent the one reviewed write.
  for(const mutate of ['input','preview'] as const){
    await source.fill(valid);await review.click();await expect(confirm).toBeEnabled();
    await confirm.evaluate((button,{key,mutate})=>{
      const host=button.closest('section[aria-label="MCP endpoint inventory transfer"]');
      const input=host?.querySelector('textarea[aria-label="Paste endpoint backup JSON"]');
      const preview=host?.querySelector('pre[aria-label="Exact endpoint merge preview"]');
      if(!(input instanceof HTMLTextAreaElement)||!preview)throw Error('Missing current review controls');
      const original=Storage.prototype.getItem;let armed=false,reads=0;
      Object.defineProperty(window,'mcpTransferMutation',{configurable:true,value:{changed:false}});
      button.addEventListener('click',event=>{armed=event.isTrusted&&button.isConnected;},{capture:true,once:true});
      Storage.prototype.getItem=function(k:string){
        const value=original.call(this,k);
        if(armed&&k===key&&++reads===2){
          Storage.prototype.getItem=original;
          if(mutate==='input')input.value='Changed input after raw read';
          else preview.textContent='Changed preview after raw read';
          (window as any).mcpTransferMutation.changed=true;
        }
        return value;
      };
    },{key:endpointTransferKey,mutate});
    await confirm.click();
    expect(await page.evaluate(()=>(window as any).mcpTransferMutation.changed)).toBe(true);
    await expect(confirm).toHaveCount(0);expect(await stored()).toBe(before);
  }
  await source.fill(valid);await review.click();await expect(confirm).toBeEnabled();
  const newer=JSON.stringify([legacy,{name:'Newer fixture',endpoint:'http://127.0.0.1:8777/mcp'}]);
  await page.evaluate(({key,newer})=>localStorage.setItem(key,newer),{key:endpointTransferKey,newer});
  await confirm.click();await expect(panel.getByRole('alert')).toContainText('Saved MCP endpoints changed');
  expect(await stored()).toBe(newer);
  await panel.getByRole('button',{name:'Close endpoint transfer'}).click();
  await opener.click(); // stale parent inventory refresh, no preview/merge yet
  await expect(panel).toHaveCount(0);await expect(page.getByText('Newer fixture',{exact:true})).toBeVisible();
  await opener.click();await panel.getByRole('button',{name:'Import endpoints JSON'}).click();
  await source.fill(valid);await review.click();await expect(confirm).toBeEnabled();
  // The exact trusted confirm's final storage read retires this view A→B→A.
  // A raw getter must not be able to append the former reviewed import.
  await confirm.evaluate(async(button,key)=>{
    const path='/src/store/useAgentStore.ts';const {useAgentStore}=await import(path);
    const original=Storage.prototype.getItem;let armed=false,reads=0;
    Object.defineProperty(window,'mcpTransferFixture',{value:{retired:false}});
    button.addEventListener('click',event=>{armed=event.isTrusted&&button.isConnected;},{capture:true,once:true});
    Storage.prototype.getItem=function(k:string){
      const value=original.call(this,k);
      if(armed&&k===key&&++reads===2){
        Storage.prototype.getItem=original;
        const state=useAgentStore.getState();state.setView('workspace');state.setView('settings');
        (window as any).mcpTransferFixture.retired=true;
      }
      return value;
    };
  },endpointTransferKey);
  await confirm.click();
  expect(await page.evaluate(()=>(window as any).mcpTransferFixture.retired)).toBe(true);
  await expect(panel).toHaveCount(0);expect(await stored()).toBe(newer);
  // Reopen via real controls. The same stale preview or pasted text does
  // not survive a transfer owner transition, even when Settings returns.
  await page.getByRole('button',{name:'MCP Servers',exact:true}).click();
  await opener.click();await panel.getByRole('button',{name:'Import endpoints JSON'}).click();
  await expect(source).toHaveValue('');
  await source.fill(valid);await review.click();await confirm.click();
  expect(JSON.parse((await stored())!)).toEqual([...JSON.parse(newer),endpointB]);
  expect(requests).toEqual([]);
});

test('MCP endpoint transfer discards exact review on session ABA, hidden document and page exit',async({page})=>{
  const {opener,panel,stored,requests}=await openEndpointTransferFixture(page),before=await stored();
  const source=panel.getByLabel('Paste endpoint backup JSON');
  const review=panel.getByRole('button',{name:'Review endpoint import'});
  const confirm=panel.getByRole('button',{name:'Add new MCP endpoints',exact:true});
  for(const transition of ['session','hidden','pagehide'] as const){
    await panel.getByRole('button',{name:'Import endpoints JSON'}).click();
    await expect(source).toHaveValue('');await source.fill(backupEndpoint([endpointB]));
    await review.click();await expect(confirm).toBeEnabled();
    const retired=await confirm.elementHandle();if(!retired)throw Error('Expected current transfer confirmation');
    // Synthetic lifecycle changes exercise the real existing store/window
    // subscriptions, not an alternate import or storage-writing path.
    await page.evaluate(async transition=>{
      if(transition==='session'){
        const path='/src/store/useAgentStore.ts';const {useAgentStore}=await import(path);
        const original=useAgentStore.getState().currentSessionId;
        useAgentStore.setState({currentSessionId:'retired-mcp-transfer-fixture'});
        useAgentStore.setState({currentSessionId:original});
      }else if(transition==='hidden'){
        Object.defineProperty(document,'hidden',{configurable:true,value:true});
        document.dispatchEvent(new Event('visibilitychange'));
        Reflect.deleteProperty(document,'hidden');
        document.dispatchEvent(new Event('visibilitychange'));
      }else window.dispatchEvent(new Event('pagehide'));
    },transition);
    await expect(panel).toHaveCount(0);
    await retired.evaluate(el=>(el as HTMLButtonElement).click());expect(await stored()).toBe(before);
    await opener.click();await expect(panel).toBeVisible();
  }
  expect(requests).toEqual([]);
});


test.describe('owned local MCP discovery and report lifetime',()=>{
  test.use({serviceWorkers:'block'});
  test('real discovery gestures retire held RPCs and old manual reports across owner, view, visibility and observed inventory changes',async({page})=>{
    test.setTimeout(90_000);
    const app=new URL(process.env.MANUS_TEST_BASE_URL||'http://localhost:3000');
    const owner='mcp-discovery-fixture-a',other='mcp-discovery-fixture-b',storageKey='manus-local-mcp-v1';
    type Method='initialize'|'notifications/initialized'|'tools/list';
    type Gate={method:Method;promise:Promise<void>;release:()=>void;settled:boolean};
    let nextAttempt=0,armedGate:Gate|undefined;
    const gates:Gate[]=[],recorded:Array<{attempt:number;method:string;credential:boolean}>=[];
    const arm=(method:Method)=>{
      let release!:()=>void;
      const promise=new Promise<void>(resolve=>{release=resolve;});
      const gate:Gate={method,promise,release,settled:false};gates.push(gate);armedGate=gate;return gate;
    };
    const fixture=createServer(async(req,res)=>{
      if(req.headers.origin!==app.origin)return res.writeHead(403).end();
      res.setHeader('Access-Control-Allow-Origin',app.origin);
      res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers','Content-Type, MCP-Session-Id, MCP-Protocol-Version');
      res.setHeader('Access-Control-Expose-Headers','MCP-Session-Id');
      if(req.method==='OPTIONS')return res.writeHead(204).end();
      if(req.method!=='POST'||req.url!=='/mcp')return res.writeHead(405).end();
      let raw='';for await(const chunk of req)raw+=chunk;
      const rpc=JSON.parse(raw),attempt=rpc.method==='initialize'?++nextAttempt:Number(String(req.headers['mcp-session-id']).replace('owned-discovery-',''));
      recorded.push({attempt,method:rpc.method,credential:!!(req.headers.authorization||req.headers.cookie)});
      if(!Number.isSafeInteger(attempt)||attempt<=0)return res.writeHead(400).end();
      const gate=armedGate;
      if(gate&&rpc.method===gate.method){armedGate=undefined;await gate.promise;gate.settled=true;if(res.destroyed)return;}
      const reply=(value:unknown)=>res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({jsonrpc:'2.0',id:rpc.id,result:value}));
      if(rpc.method==='initialize'){
        res.setHeader('MCP-Session-Id','owned-discovery-'+attempt);
        return reply({protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'Owned discovery fixture',version:'1'}});
      }
      if(req.headers['mcp-protocol-version']!=='2025-11-25')return res.writeHead(400).end();
      if(rpc.method==='notifications/initialized')return res.writeHead(202).end();
      if(rpc.method==='tools/list')return reply({tools:[{name:'owned_fixture_tool_'+attempt,
        annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},
        inputSchema:{type:'object',properties:{note:{type:'string',maxLength:40}},required:['note'],additionalProperties:false}}]});
      return res.writeHead(405).end();
    });
    await new Promise<void>(resolve=>fixture.listen(0,'127.0.0.1',resolve));
    const endpoint='http://127.0.0.1:'+(fixture.address() as AddressInfo).port+'/mcp';
    const row={name:'Owned discovery',endpoint},alternate={name:'Other synthetic endpoint',endpoint:endpoint+'/other'};
    const initialRaw=JSON.stringify([row]),alternateRaw=JSON.stringify([alternate]);
    const blocked:string[]=[];
    await page.route('**/*',route=>{
      const request=route.request(),target=new URL(request.url());
      let path:string;try{path=decodeURIComponent(target.pathname);}catch{path='\u0000';}
      if(target.origin===app.origin&&['GET','HEAD'].includes(request.method())&&
        !/[\u0000-\u0020\u007f%\\]/.test(path)&&!path.split('/').some(part=>part==='.'||part==='..')&&!/^\/+api(?:\/|$)/i.test(path))
        return route.continue();
      if(target.href===endpoint&&['OPTIONS','POST'].includes(request.method()))return route.continue();
      blocked.push(request.method()+' '+target.origin);return route.abort();
    });
    await page.addInitScript(({owner,other,storageKey,initialRaw})=>{
      const now=Date.now(),save=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
      save('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[]});
      save('manus-agent-store',{currentSessionId:owner,sessions:[{id:owner,title:'Owned discovery A',status:'idle',timestamp:now},
        {id:other,title:'Owned discovery B',status:'idle',timestamp:now-1}]});
      save('manus-task-queue-store',{tasks:[],runnerEnabled:false});
      localStorage.setItem('manus-composer-draft-v2:session:'+owner,'Keep local discovery draft.');
      localStorage.setItem('manus-composer-draft-v2:session:'+other,'Keep other draft.');
      localStorage.setItem(storageKey,initialRaw);
    },{owner,other,storageKey,initialRaw});
    const saved=()=>page.evaluate(({owner,other,storageKey})=>({
      metadata:localStorage.getItem(storageKey),draft:localStorage.getItem('manus-composer-draft-v2:session:'+owner),
      otherDraft:localStorage.getItem('manus-composer-draft-v2:session:'+other),queue:localStorage.getItem('manus-task-queue-store'),
      transcript:localStorage.getItem('manus-transcript-store'),approvals:localStorage.getItem('manus-approval-store'),
    }),{owner,other,storageKey});
    const settled=()=>page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const calls=(attempt:number,methods:readonly Method[]=['initialize','notifications/initialized','tools/list'])=>methods.map(method=>({attempt,method,credential:false}));
    const expected:typeof recorded=[];
    try{
      await page.setViewportSize({width:1720,height:1100});
      await page.goto(app.href);
      await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('Keep local discovery draft.');
      await page.getByRole('button',{name:'Application settings'}).click();
      const mcpCategory=page.getByRole('button',{name:'MCP Servers',exact:true});
      await mcpCategory.click();
      const discover=page.getByRole('button',{name:'Test and discover Owned discovery'});
      const prepare=page.getByRole('button',{name:'Prepare manual call',exact:true});
      const manual=page.getByRole('group',{name:'Manual local MCP tool'});
      const idle=page.getByRole('status').filter({hasText:'Not checked in this view.'});
      const checking=page.getByRole('status').filter({hasText:'Checking local endpoint…'});
      const baseline=await saved();expect(baseline.metadata).toBe(initialRaw);
      await expect(idle).toBeVisible();expect(recorded).toEqual([]);
      const waitAction=async(control:import('@playwright/test').Locator)=>{
        const geometry=()=>control.evaluate(button=>{
          if(!(button instanceof HTMLButtonElement)||!button.isConnected||button.disabled||document.hidden||!document.hasFocus())return null;
          const r=button.getBoundingClientRect(),v=window.visualViewport;
          let l=0,t=0,rr=Math.min(innerWidth,v?.width??innerWidth),bb=Math.min(innerHeight,v?.height??innerHeight);
          if(r.width<=0||r.height<=0||![r.left,r.top,r.right,r.bottom,rr,bb].every(Number.isFinite))return null;
          for(let el:HTMLElement|null=button;el;el=el.parentElement){
            const css=getComputedStyle(el);
            if(el.hidden||el.inert||el.getAttribute('aria-hidden')==='true'||css.display==='none'||css.visibility!=='visible'||
              Number(css.opacity)!==1||[css.filter,css.clipPath,css.getPropertyValue('mask-image'),css.getPropertyValue('-webkit-mask-image')].some(x=>x&&x!=='none'))return null;
            if(el===button)continue;
            const q=el.getBoundingClientRect(),x=q.left+el.clientLeft,y=q.top+el.clientTop;
            if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowX)){l=Math.max(l,x);rr=Math.min(rr,x+el.clientWidth);}
            if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowY)){t=Math.max(t,y);bb=Math.min(bb,y+el.clientHeight);}
          }
          if(r.left<l||r.top<t||r.right>rr||r.bottom>bb)return null;
          const dx=Math.min(6,r.width/4),dy=Math.min(6,r.height/4);
          const hit=[[r.left+dx,r.top+dy],[r.right-dx,r.top+dy],[r.left+dx,r.bottom-dy],[r.right-dx,r.bottom-dy],
            [(r.left+r.right)/2,(r.top+r.bottom)/2]].every(([x,y])=>{const el=document.elementFromPoint(x,y);return !!el&&button.contains(el);});
          return hit?[r.left,r.top,r.right,r.bottom,l,t,rr,bb]:null;
        });
        await expect.poll(async()=>{const before=await geometry();await settled();const after=await geometry();
          return !!before&&!!after&&JSON.stringify(before)===JSON.stringify(after);}).toBe(true);
      };
      const visualRefusals=async(control:import('@playwright/test').Locator)=>{
        for(const mode of [
          {property:'opacity',value:'0.001',ancestor:false,before:true},
          {property:'opacity',value:'0.001',ancestor:true,before:false},
          {property:'filter',value:'opacity(0)',ancestor:true,before:false},
          {property:'mask-image',value:'linear-gradient(transparent, transparent)',ancestor:false,before:false},
          {property:'clip-path',value:'inset(0px)',ancestor:false,before:false},
        ]){
          await waitAction(control);
          const exact=await control.elementHandle();if(!exact)throw Error('Missing current synthetic MCP visual control.');
          await exact.evaluate((button,mode)=>{
            const target=mode.ancestor?button.parentElement:button;
            if(!(target instanceof HTMLElement))throw Error('Missing exact synthetic visual fixture.');
            const old=target.style.getPropertyValue(mode.property),priority=target.style.getPropertyPriority(mode.property);
            const receipt={calls:0,trusted:false,changed:false};
            const apply=()=>{target.style.setProperty(mode.property,mode.value);receipt.changed=target.style.getPropertyValue(mode.property)!==old;};
            Object.defineProperty(button,'__fixtureMcpDiscoveryVisibility',{configurable:true,value:receipt});
            Object.defineProperty(button,'__fixtureMcpDiscoveryVisibilityRestore',{configurable:true,value:()=>{
              if(old)target.style.setProperty(mode.property,old,priority);else target.style.removeProperty(mode.property);
            }});
            if(mode.before)apply();
            button.addEventListener('click',event=>{
              if(!event.isTrusted||event.currentTarget!==button||!button.isConnected)return;
              receipt.calls++;receipt.trusted=true;if(!mode.before)apply();
            },{capture:true,once:true});
          },mode);
          try{
            await exact.click();
            expect(await exact.evaluate(el=>Object.getOwnPropertyDescriptor(el,'__fixtureMcpDiscoveryVisibility')?.value))
              .toEqual({calls:1,trusted:true,changed:true});
            await settled();expect(recorded).toEqual(expected);await expect(manual).toHaveCount(0);
          }finally{
            await exact.evaluate(el=>{
              const restore:unknown=Object.getOwnPropertyDescriptor(el,'__fixtureMcpDiscoveryVisibilityRestore')?.value;
              if(typeof restore!=='function')throw Error('Missing synthetic visual restoration.');
              restore();
            });
          }
          await waitAction(control);
        }
      };
      const armClickRetirement=async(control:import('@playwright/test').Locator,mode:'owner'|'raw')=>{
        await waitAction(control);
        const exact=await control.elementHandle();if(!exact)throw Error('Missing current synthetic MCP control.');
        await exact.evaluate(async(button,{owner,other,storageKey,mode})=>{
          const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);
          const evidence={calls:0,trusted:false,changed:false,restored:false};
          Object.defineProperty(button,'__fixtureMcpDiscoveryClick',{configurable:true,value:evidence});
          button.addEventListener('click',event=>{
            if(!event.isTrusted||event.currentTarget!==button||!button.isConnected)return;
            evidence.calls++;evidence.trusted=true;
            const retire=()=>{
              useAgentStore.getState().setCurrentSession(other);
              evidence.changed=useAgentStore.getState().currentSessionId===other;
              useAgentStore.getState().setCurrentSession(owner);
              evidence.restored=useAgentStore.getState().currentSessionId===owner;
            };
            if(mode==='owner')retire();
            else{
              const original=Storage.prototype.getItem;
              Storage.prototype.getItem=function(key:string){
                const result=original.call(this,key);
                if(key===storageKey){Storage.prototype.getItem=original;retire();}
                return result;
              };
            }
          },{capture:true,once:true});
        },{owner,other,storageKey,mode});
        await exact.click();
        expect(await exact.evaluate(el=>Object.getOwnPropertyDescriptor(el,'__fixtureMcpDiscoveryClick')?.value))
          .toEqual({calls:1,trusted:true,changed:true,restored:true});
        await settled();
      };
      await discover.evaluate(el=>(el as HTMLButtonElement).click());await settled();
      expect(recorded).toEqual([]);
      await visualRefusals(discover);expect(recorded).toEqual([]);
      await armClickRetirement(discover,'owner');await expect(idle).toBeVisible();expect(recorded).toEqual([]);
      await armClickRetirement(discover,'raw');await expect(idle).toBeVisible();expect(recorded).toEqual([]);
      const fresh=async()=>{
        const attempt=nextAttempt+1;
        await waitAction(discover);await discover.click();expected.push(...calls(attempt));
        await expect(page.getByText('owned_fixture_tool_'+attempt,{exact:true})).toBeVisible();
        await expect(prepare).toBeEnabled();expect(recorded).toEqual(expected);
        return attempt;
      };
      const completed=await fresh();
      await prepare.evaluate(el=>(el as HTMLButtonElement).click());await settled();await expect(manual).toHaveCount(0);
      expect(recorded).toEqual(expected);
      await visualRefusals(prepare);expect(recorded).toEqual(expected);
      await armClickRetirement(prepare,'owner');await expect(idle).toBeVisible();
      await expect(page.getByText('owned_fixture_tool_'+completed,{exact:true})).toHaveCount(0);
      await expect(manual).toHaveCount(0);expect(recorded).toEqual(expected);
      for(const mode of ['owner','record','view','hidden','page','inventory'] as const){
        const method=mode==='hidden'||mode==='page'?'tools/list':'initialize',gate=arm(method);
        const attempt=nextAttempt+1;
        await waitAction(discover);await discover.click();
        expected.push(...calls(attempt,method==='initialize'?['initialize']:['initialize','notifications/initialized','tools/list']));
        await expect.poll(()=>recorded).toEqual(expected);await expect(checking).toBeVisible();
        if(mode==='inventory'){
          // Observe changed metadata during the exact next RPC check, then
          // restore the stored bytes. This is not a real cross-window CAS.
          await page.evaluate(({storageKey,alternateRaw})=>{
            const original=Storage.prototype.getItem,write=Storage.prototype.setItem;
            const receipt={changed:false,restored:false};
            Object.defineProperty(window,'__fixtureMcpInventoryRead',{configurable:true,value:receipt});
            Storage.prototype.getItem=function(key:string){
              if(key!==storageKey)return original.call(this,key);
              Storage.prototype.getItem=original;
              const before=original.call(this,key);if(before===null)throw Error('Missing synthetic inventory.');
              write.call(this,key,alternateRaw);
              const observed=original.call(this,key);receipt.changed=observed===alternateRaw;
              write.call(this,key,before);receipt.restored=original.call(this,key)===before;
              return observed;
            };
          },{storageKey,alternateRaw});
          gate.release();
          await expect.poll(()=>page.evaluate(()=>Object.getOwnPropertyDescriptor(window,'__fixtureMcpInventoryRead')?.value))
            .toEqual({changed:true,restored:true});
          await expect(page.getByRole('alert')).toContainText('Saved MCP endpoints changed');
          // Reload the actual restored inventory through the same storage
          // notification path, without initiating another discovery.
          await page.evaluate(storageKey=>window.dispatchEvent(new StorageEvent('storage',{key:storageKey})),storageKey);
        }else if(mode==='hidden'){
          await page.evaluate(()=>{
            const original=Object.getOwnPropertyDescriptor(document,'hidden');
            Object.defineProperty(document,'hidden',{configurable:true,value:true});
            document.dispatchEvent(new Event('visibilitychange'));
            if(original)Object.defineProperty(document,'hidden',original);else Reflect.deleteProperty(document,'hidden');
            document.dispatchEvent(new Event('visibilitychange'));
          });
        }else if(mode==='page'){
          await page.evaluate(()=>{
            window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
            window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
          });
        }else{
          const proof=await page.evaluate(async({owner,other,mode})=>{
            const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);
            if(mode==='owner'){
              useAgentStore.getState().setCurrentSession(other);const changed=useAgentStore.getState().currentSessionId===other;
              useAgentStore.getState().setCurrentSession(owner);return changed&&useAgentStore.getState().currentSessionId===owner;
            }
            if(mode==='view'){
              useAgentStore.getState().setView('workspace');const changed=useAgentStore.getState().view==='workspace';
              useAgentStore.getState().setView('settings');return changed&&useAgentStore.getState().view==='settings';
            }
            const before=useAgentStore.getState().sessions,source=before.find((item:{id:string})=>item.id===owner);
            if(!source)throw Error('Missing synthetic session.');
            const replacement={...source};useAgentStore.setState({sessions:before.map((item:{id:string})=>item===source?replacement:item)});
            const changed=useAgentStore.getState().sessions.find((item:{id:string})=>item.id===owner)===replacement;
            useAgentStore.setState({sessions:before});return changed&&useAgentStore.getState().sessions===before;
          },{owner,other,mode});
          expect(proof).toBe(true);
          if(mode==='view')await mcpCategory.click();
        }
        await expect(idle).toBeVisible();await expect(discover).toBeEnabled();
        await expect(checking).toHaveCount(0);await expect(prepare).toHaveCount(0);await expect(manual).toHaveCount(0);
        gate.release();await expect.poll(()=>gate.settled).toBe(true);await settled();
        expect(recorded).toEqual(expected);await expect(page.getByText('owned_fixture_tool_'+attempt,{exact:true})).toHaveCount(0);
        await fresh();expect(await saved()).toEqual(baseline);
      }
      // The existing reviewed structural help is still local. Retiring
      // its *same-owner* exact review inside the observed draft read must
      // block the append, even though the current report stays available.
      await waitAction(prepare);await prepare.click();await expect(manual).toBeVisible();
      const help=manual.getByRole('button',{name:'Prepare argument-help draft'});
      const add=manual.getByRole('button',{name:'Add reviewed summary to composer'});
      await help.click();await expect(add).toBeEnabled();
      const discard=manual.getByRole('button',{name:'Discard help draft',exact:true});
      const retiredAdd=await add.elementHandle(),exactDiscard=await discard.elementHandle();
      if(!retiredAdd||!exactDiscard)throw Error('Missing exact synthetic reviewed help controls.');
      await retiredAdd.evaluate((button,{discard,owner})=>{
        const original=Storage.prototype.getItem;
        const receipt={trusted:false,discarded:false,calls:0};
        Object.defineProperty(button,'__fixtureMcpHelpRetirement',{configurable:true,value:receipt});
        discard.addEventListener('click',event=>{if(event.currentTarget===discard&&discard.isConnected)receipt.calls++;},{capture:true,once:true});
        button.addEventListener('click',event=>{
          if(!event.isTrusted||event.currentTarget!==button||!button.isConnected)return;
          receipt.trusted=true;
          Storage.prototype.getItem=function(key:string){
            const value=original.call(this,key);
            if(key==='manus-composer-draft-v2:session:'+owner){
              Storage.prototype.getItem=original;
              if(!(discard instanceof HTMLButtonElement)||!discard.isConnected)throw Error('Missing exact synthetic review discard.');
              discard.click();receipt.discarded=receipt.calls===1;
            }
            return value;
          };
        },{capture:true,once:true});
      },{discard:exactDiscard,owner});
      await retiredAdd.click();
      expect(await retiredAdd.evaluate(el=>Object.getOwnPropertyDescriptor(el,'__fixtureMcpHelpRetirement')?.value))
        .toEqual({trusted:true,discarded:true,calls:1});
      await expect(add).toHaveCount(0);await expect(manual).toBeVisible();
      expect(await saved()).toEqual(baseline);expect(recorded).toEqual(expected);
      // Another freshly reviewed help must also refuse a late actual
      // changed inventory observed after the saved-draft read.
      await help.click();await expect(add).toBeEnabled();
      const exactAdd=await add.elementHandle();if(!exactAdd)throw Error('Missing current reviewed help button.');
      await exactAdd.evaluate((button,{owner,storageKey,alternateRaw})=>{
        const original=Storage.prototype.getItem,write=Storage.prototype.setItem;
        const receipt={trusted:false,changed:false};
        Object.defineProperty(button,'__fixtureMcpHelpRead',{configurable:true,value:receipt});
        button.addEventListener('click',event=>{
          if(!event.isTrusted||event.currentTarget!==button||!button.isConnected)return;
          receipt.trusted=true;
          Storage.prototype.getItem=function(key:string){
            const value=original.call(this,key);
            if(key==='manus-composer-draft-v2:session:'+owner){
              Storage.prototype.getItem=original;write.call(this,storageKey,alternateRaw);
              receipt.changed=original.call(this,storageKey)===alternateRaw;
            }
            return value;
          };
        },{capture:true,once:true});
      },{owner,storageKey,alternateRaw});
      await exactAdd.click();
      expect(await exactAdd.evaluate(el=>Object.getOwnPropertyDescriptor(el,'__fixtureMcpHelpRead')?.value)).toEqual({trusted:true,changed:true});
      await expect(page.getByRole('alert')).toContainText('Saved MCP endpoints changed');
      await expect(manual).toHaveCount(0);await expect(mcpCategory).toBeVisible();
      expect(await saved()).toEqual({...baseline,metadata:alternateRaw});expect(recorded).toEqual(expected);
      await page.evaluate(({storageKey,initialRaw})=>{
        localStorage.setItem(storageKey,initialRaw);window.dispatchEvent(new StorageEvent('storage',{key:storageKey}));
      },{storageKey,initialRaw});
      await expect(idle).toBeVisible();await fresh();
      expect(await saved()).toEqual(baseline);expect(blocked).toEqual([]);
    }finally{
      for(const gate of gates)gate.release();
      fixture.closeAllConnections();await new Promise<void>(resolve=>fixture.close(()=>resolve()));
    }
  });
});
