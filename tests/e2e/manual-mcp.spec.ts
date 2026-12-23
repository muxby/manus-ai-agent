import {expect,test} from '@playwright/test';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';

test('manual MCP requires a trusted exact preview and rechecks a fresh literal endpoint contract',async({page})=>{
  const app=new URL(process.env.MANUS_TEST_BASE_URL||'http://localhost:3000');
  const records:Array<{method:string;params:unknown;session:unknown;credential:boolean;path:string}>=[];
  let session=0,changed=false,hold=false,release:undefined|(()=>void);
  let announce:undefined|(()=>void);
  const fixture=createServer(async(req,res)=>{
    if(req.headers.origin!==app.origin)return res.writeHead(403).end();
    res.setHeader('Access-Control-Allow-Origin',app.origin);
    res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers','Content-Type, MCP-Session-Id, MCP-Protocol-Version');
    res.setHeader('Access-Control-Expose-Headers','MCP-Session-Id');
    if(req.method==='OPTIONS')return res.writeHead(204).end();
    if(req.method!=='POST'||req.url!=='/mcp')return res.writeHead(405).end();
    let raw='';for await(const chunk of req)raw+=chunk;
    const rpc=JSON.parse(raw);
    records.push({method:rpc.method,params:rpc.params,session:req.headers['mcp-session-id'],credential:!!(req.headers.authorization||req.headers.cookie),path:req.url});
    const result=(value:unknown)=>res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({jsonrpc:'2.0',id:rpc.id,result:value}));
    if(rpc.method==='initialize'){
      res.setHeader('MCP-Session-Id','mcp-fixture-'+(++session));
      return result({protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'Trusted test fixture',version:'1'}});
    }
    if(req.headers['mcp-session-id']!=='mcp-fixture-'+session||req.headers['mcp-protocol-version']!=='2025-11-25')return res.writeHead(400).end();
    if(rpc.method==='notifications/initialized')return res.writeHead(202).end();
    if(rpc.method==='tools/list'){
      if(hold){announce?.();await new Promise<void>(r=>{release=r;});}
      return result({tools:[{name:'echo_count',description:changed?'Changed contract':'Count words in a benign fixture',
        annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},
        inputSchema:{type:'object',properties:{text:{type:'string',maxLength:60}},required:['text'],additionalProperties:false}}]});
    }
    if(rpc.method==='tools/call')return result({content:[{type:'text',text:'MCP_RESULT_ONLY <img src="https://invalid.test/image"> '+rpc.params.arguments.text.split(/\s+/).length}],isError:false});
    return res.writeHead(405).end();
  });
  await new Promise<void>(resolve=>fixture.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+(fixture.address() as AddressInfo).port, endpoint=origin+'/mcp';
  const external:string[]=[];
  await page.route('**/*',route=>{
    const address=new URL(route.request().url()).origin;
    if(address===app.origin||address===origin)return route.continue();
    external.push(address);return route.abort();
  });
  const panel=page.getByRole('group',{name:'Manual local MCP tool'});
  const prepare=()=>panel.getByRole('button',{name:'Validate and preview call'}).click();
  const approve=async()=>{
    await panel.getByRole('checkbox').check();
    await panel.getByRole('button',{name:'Run approved call once'}).click();
  };
  try{
    await page.goto(app.href);
    await page.getByRole('button',{name:'Skip Setup'}).click();
    await page.getByRole('button',{name:'Application settings'}).click();
    await page.getByRole('button',{name:'MCP Servers',exact:true}).click();
    await page.getByRole('button',{name:'Add MCP endpoint'}).click();
    await page.getByLabel('Server label').fill('Synthetic echo');
    await page.getByLabel('Local MCP endpoint').fill(endpoint);
    await page.getByRole('button',{name:'Save MCP endpoint'}).click();
    expect(records).toEqual([]);
    await page.getByRole('button',{name:'Test and discover Synthetic echo'}).click();
    await page.getByRole('button',{name:'Prepare manual call'}).click();
    await expect(panel.getByText('Endpoint: '+endpoint)).toBeVisible();
    await prepare();
    await expect(panel.getByRole('status')).toContainText('required');
    await panel.getByLabel('Tool arguments (JSON)').fill('{"text":"MCP_ARGS_ONLY alpha beta"}');
    await prepare();
    expect(records.map(x=>x.method)).toEqual(['initialize','notifications/initialized','tools/list']);
    await expect(panel.getByRole('button',{name:'Run approved call once'})).toBeDisabled();
    expect(JSON.parse(await panel.getByLabel('Exact MCP call parameters').innerText())).toEqual({name:'echo_count',arguments:{text:'MCP_ARGS_ONLY alpha beta'}});
    await panel.getByRole('checkbox').check();
    await panel.getByLabel('Tool arguments (JSON)').fill('{"text":"different draft"}');
    await expect(panel.getByRole('button',{name:'Run approved call once'})).toHaveCount(0);
    expect(records).toHaveLength(3);
    await panel.getByLabel('Tool arguments (JSON)').fill('{"text":"MCP_ARGS_ONLY alpha beta"}');
    await prepare();
    await expect(panel.getByRole('checkbox')).not.toBeChecked();
    await approve();
    const result=panel.getByLabel('Actual MCP tool result');
    await expect(result).toContainText('MCP_RESULT_ONLY');
    await expect(result.locator('img')).toHaveCount(0);
    expect(JSON.parse(await result.innerText()).content[0].text).toBe('MCP_RESULT_ONLY <img src="https://invalid.test/image"> 3');
    expect(records.map(x=>x.method)).toEqual(['initialize','notifications/initialized','tools/list','initialize','notifications/initialized','tools/list','tools/call']);
    expect(records.at(-1)).toMatchObject({path:'/mcp',session:'mcp-fixture-2',credential:false,params:{name:'echo_count',arguments:{text:'MCP_ARGS_ONLY alpha beta'}}});
    expect(records.every(x=>!x.credential)).toBe(true);
    await expect(panel.getByRole('button',{name:'Run approved call once'})).toHaveCount(0);
    changed=true;await prepare();await approve();
    await expect(panel.getByRole('status')).toContainText('contract changed');
    await expect(result).toHaveCount(0);
    expect(records.filter(x=>x.method==='tools/call')).toHaveLength(1);
    changed=false;hold=true;
    const waiting=new Promise<void>(resolve=>{announce=resolve;});
    await prepare();await approve();await waiting;
    await panel.getByRole('button',{name:'Cancel manual call'}).click();
    release?.();
    await expect(panel.getByRole('status')).toContainText('Cancelled locally');
    expect(records.filter(x=>x.method==='tools/call')).toHaveLength(1);
    hold=false;
    await prepare();
    await panel.getByRole('checkbox').check();
    await page.getByRole('button',{name:'Remove Synthetic echo'}).click();
    await expect(panel).toHaveCount(0);
    // Removing/re-adding even the identical literal endpoint cannot revive
    // its former preview or acknowledgement.
    await page.getByRole('button',{name:'Add MCP endpoint'}).click();
    await page.getByLabel('Server label').fill('Synthetic echo');
    await page.getByLabel('Local MCP endpoint').fill(endpoint);
    await page.getByRole('button',{name:'Save MCP endpoint'}).click();
    await page.getByRole('button',{name:'Test and discover Synthetic echo'}).click();
    await page.getByRole('button',{name:'Prepare manual call'}).click();
    await expect(panel.getByRole('button',{name:'Run approved call once'})).toHaveCount(0);
    expect(records.filter(x=>x.method==='tools/call')).toHaveLength(1);

    // Closing the Settings view while rechecking the exact contract aborts
    // before tools/call dispatch, rather than merely hiding a result.
    hold=true;
    const pendingView=new Promise<void>(resolve=>{announce=resolve;});
    await panel.getByLabel('Tool arguments (JSON)').fill('{"text":"leave settings"}');
    await prepare();await approve();await pendingView;
    await page.getByRole('button',{name:'Back to workspace'}).click();
    await expect(panel).toHaveCount(0);
    hold=false;release?.();
    await page.getByRole('button',{name:'Application settings'}).click();
    await page.getByRole('button',{name:'MCP Servers',exact:true}).click();
    await expect(page.getByText('Not checked in this view.')).toBeVisible();
    await page.getByRole('button',{name:'Test and discover Synthetic echo'}).click();
    await page.getByRole('button',{name:'Prepare manual call'}).click();
    expect(records.filter(x=>x.method==='tools/call')).toHaveLength(1);

    // An actual second tab on the same app origin removes the endpoint while
    // this view's approved call is parked at its post-consent recheck.
    hold=true;
    const pendingStorage=new Promise<void>(resolve=>{announce=resolve;});
    await panel.getByLabel('Tool arguments (JSON)').fill('{"text":"cross-tab revocation"}');
    await prepare();await approve();await pendingStorage;
    const other=await page.context().newPage();
    try {
      await other.route('**/*',route=>new URL(route.request().url()).origin===app.origin
        ? route.fulfill({contentType:'text/html',body:'<!doctype html><title>Local storage fixture</title>'}) : route.abort());
      await other.goto(app.origin+'/local-storage-fixture');
      await other.evaluate(()=>localStorage.removeItem('manus-local-mcp-v1'));
      await expect(panel).toHaveCount(0);
      await expect(page.getByText('No MCP servers configured.')).toBeVisible();
      hold=false;release?.();
      // A new explicit discovery provides a complete request barrier; the
      // removed endpoint's pending call must not reappear or dispatch.
      await page.getByRole('button',{name:'Add MCP endpoint'}).click();
      await page.getByLabel('Server label').fill('Synthetic echo');
      await page.getByLabel('Local MCP endpoint').fill(endpoint);
      await page.getByRole('button',{name:'Save MCP endpoint'}).click();
      await page.getByRole('button',{name:'Test and discover Synthetic echo'}).click();
      await page.getByRole('button',{name:'Prepare manual call'}).click();
      expect(records.filter(x=>x.method==='tools/call')).toHaveLength(1);
      await expect(panel.getByLabel('Actual MCP tool result')).toHaveCount(0);
    }finally{await other.close();}
    expect(await page.evaluate(()=>JSON.stringify(Object.entries(localStorage)))).not.toMatch(/MCP_ARGS_ONLY|MCP_RESULT_ONLY/);
    expect(external).toEqual([]);
  }finally{release?.();fixture.closeAllConnections();await new Promise<void>(resolve=>fixture.close(()=>resolve()));}
});
