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
    await page.getByRole('button',{name:'Test and discover Garden'}).click();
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
    await page.getByRole('button',{name:'Test and discover Denied'}).click();
    await expect(page.getByRole('status').filter({hasText:'The server denied discovery'})).toBeVisible();
    await add('Redirect',endpoint+'/redirect');
    await page.getByRole('button',{name:'Test and discover Redirect'}).click();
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
    await page.getByRole('button',{name:'Test and discover Initial choice'}).click();
    await expect(page.getByRole('alert')).toContainText('Saved MCP endpoints changed');
    await expect(page.getByRole('button',{name:'Test and discover Initial choice'})).toHaveCount(0);
    expect(methods).toEqual([]);
    await page.getByRole('button',{name:'Test and discover Fresh choice'}).click();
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
