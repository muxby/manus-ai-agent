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
        inputSchema:{type:'object',properties:{text:{type:'string',maxLength:60}},required:['text'],additionalProperties:false}},
        {name:'inspect_only',description:'No eligible behavior declarations',inputSchema:{type:'object'}}]});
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
    const eligible=page.getByRole('listitem').filter({has:page.getByText('echo_count',{exact:true})}).last();
    const inspectionOnly=page.getByRole('listitem').filter({has:page.getByText('inspect_only',{exact:true})}).last();
    await expect(inspectionOnly.getByText('Inspection only.',{exact:true})).toBeVisible();
    await expect(inspectionOnly.getByRole('button',{name:'Prepare manual call'})).toHaveCount(0);
    await expect(eligible.getByText('Inspection only.',{exact:true})).toHaveCount(0);
    await expect(eligible.getByRole('button',{name:'Prepare manual call'})).toBeEnabled();
    expect(records.map(x=>x.method)).toEqual(['initialize','notifications/initialized','tools/list']);
    await eligible.getByRole('button',{name:'Prepare manual call'}).click();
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

test('reviewed local MCP argument help appends only structural metadata to the exact composer session without a call or submit',async({page})=>{
  const app=new URL(process.env.MANUS_TEST_BASE_URL||'http://localhost:3000');
  const endpoint='http://127.0.0.1:8765/private-endpoint-canary';
  const posts:string[]=[];
  await page.route('**/*',route=>{
    if(route.request().method()==='POST')posts.push(route.request().url());
    return new URL(route.request().url()).origin===app.origin?route.continue():route.abort();
  });
  // Synthetic in-page responses only. No localhost server is started, and a
  // tools/call attempt is rejected, counted, and never sent to the network.
  await page.addInitScript(({endpoint})=>{
    if(!sessionStorage.getItem('mcp-help-draft-fixture')){
      sessionStorage.setItem('mcp-help-draft-fixture','yes');
      localStorage.clear();
      localStorage.setItem('ai-agent-settings',JSON.stringify({state:{onboarding_complete:true,shownTips:[]},version:0}));
      localStorage.setItem('manus-agent-store',JSON.stringify({state:{sessions:[
        {id:'mcp_draft_a',title:'Fixture A',status:'idle',timestamp:Date.now()},
        {id:'mcp_draft_b',title:'Fixture B',status:'idle',timestamp:Date.now()-1},
      ],currentSessionId:'mcp_draft_a'},version:0}));
      localStorage.setItem('manus-composer-draft-v2:session:mcp_draft_a','A existing  \n');
      localStorage.setItem('manus-composer-draft-v2:session:mcp_draft_b','B unchanged');
    }
    const calls:string[]=[];
    (window as unknown as {__mcpHelpCalls:string[]}).__mcpHelpCalls=calls;
    const actual=window.fetch.bind(window);
    window.fetch=async(input,init)=>{
      if(String(input)!==endpoint)return actual(input,init);
      const rpc=JSON.parse(String(init?.body));
      calls.push(rpc.method);
      if(rpc.method==='initialize')return Response.json({jsonrpc:'2.0',id:1,result:{
        protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'private-server-canary',version:'1'}
      }});
      if(rpc.method==='notifications/initialized')return new Response(null,{status:202});
      if(rpc.method==='tools/list')return Response.json({jsonrpc:'2.0',id:2,result:{tools:[{
        name:'help_fixture',description:'private-description-canary',inputSchema:{
          type:'object',required:['label'],additionalProperties:false,properties:{
            label:{type:'string',minLength:1,maxLength:80,enum:['private-enum-canary','another value']},
            count:{type:'integer',minimum:0,maximum:10},
          },
        },annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},
      }]}});
      throw Error('No actual tool call permitted in this fixture');
    };
  },{endpoint});
  await page.goto(app.href);
  const editor=page.getByPlaceholder('Describe your next objective...');
  await expect(editor).toHaveValue('A existing  \n');
  const openSettings=async()=>{
    await page.getByRole('button',{name:'Application settings'}).click();
    await page.getByRole('button',{name:'MCP Servers',exact:true}).click();
  };
  const discover=async()=>{
    await page.getByRole('button',{name:'Test and discover Synthetic help',exact:true}).click();
    await page.getByRole('button',{name:'Prepare manual call',exact:true}).click();
  };
  await openSettings();
  await page.getByRole('button',{name:'Add MCP endpoint'}).click();
  await page.getByLabel('Server label').fill('Synthetic help');
  await page.getByLabel('Local MCP endpoint').fill(endpoint);
  await page.getByRole('button',{name:'Save MCP endpoint'}).click();
  await discover();
  const panel=page.getByRole('group',{name:'Manual local MCP tool'});
  const args=panel.getByLabel('Tool arguments (JSON)');
  const prepare=panel.getByRole('button',{name:'Prepare argument-help draft',exact:true});
  const exact=panel.getByLabel('Exact argument-help draft',{exact:true});
  const add=panel.getByRole('button',{name:'Add reviewed summary to composer',exact:true});
  await args.fill('{"label":"private-entered-args-canary"}');
  await expect(prepare).toBeDisabled();
  await expect(args).toHaveValue('{"label":"private-entered-args-canary"}');
  await args.fill('{}');
  await expect(prepare).toBeEnabled();
  await prepare.click();
  await expect(panel.getByText(/Reviewed draft destination: Fixture A/)).toBeVisible();
  const reviewed=await exact.textContent();
  expect(reviewed).toContain('help_fixture');expect(reviewed).toContain('enumChoicesOmitted');
  expect(reviewed).not.toMatch(/private-.*-canary|127\.0\.0\.1|another value/);
  // Fail only the reviewed append write once. The old saved draft must not
  // be removed, the app must stay in Settings, and retry needs a new review.
  await page.evaluate(()=>{
    const original=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){
      if(key==='manus-composer-draft-v2:session:mcp_draft_a'){
        Storage.prototype.setItem=original;
        throw new DOMException('Synthetic storage quota failure','QuotaExceededError');
      }
      return original.call(this,key,value);
    };
  });
  await add.click();
  await expect(panel.getByRole('status')).toHaveText('Could not save the reviewed summary locally. Your existing draft was not changed.');
  await expect(panel).toBeVisible();
  await expect(exact).toHaveCount(0);
  await expect(editor).toBeHidden();
  expect(await page.evaluate(()=>localStorage.getItem('manus-composer-draft-v2:session:mcp_draft_a'))).toBe('A existing  \n');
  await prepare.click();
  await expect(exact).toHaveText(reviewed!);
  await add.click();
  await expect(editor).toBeVisible();
  await expect(editor).toHaveValue('A existing  \n\n\n'+reviewed);
  expect(await page.evaluate(()=>localStorage.getItem('manus-composer-draft-v2:session:mcp_draft_b'))).toBe('B unchanged');
  expect(await page.evaluate(()=>(window as unknown as {__mcpHelpCalls:string[]}).__mcpHelpCalls)).toEqual([
    'initialize','notifications/initialized','tools/list',
  ]);
  // Review belongs to one selection epoch, not merely a session ID.
  await openSettings();await discover();await prepare.click();
  await expect(exact).toBeVisible();
  await page.evaluate(async()=>{
    const moduleUrl='/src/store/useAgentStore.ts';
    const {useAgentStore}=await import(moduleUrl);
    useAgentStore.getState().setCurrentSession('mcp_draft_b');
  });
  await expect(exact).toHaveCount(0);
  await expect(panel.getByText(/selected composer session changed/)).toBeVisible();
  await page.evaluate(async()=>{
    const moduleUrl='/src/store/useAgentStore.ts';
    const {useAgentStore}=await import(moduleUrl);
    useAgentStore.getState().setCurrentSession('mcp_draft_a');
  });
  await expect(add).toHaveCount(0);
  expect(await page.evaluate(()=>localStorage.getItem('manus-composer-draft-v2:session:mcp_draft_a'))).toBe('A existing  \n\n\n'+reviewed);
  expect(await page.evaluate(()=>localStorage.getItem('manus-composer-draft-v2:session:mcp_draft_b'))).toBe('B unchanged');
  await prepare.click();await expect(exact).toBeVisible();
  await page.getByRole('button',{name:'Remove Synthetic help',exact:true}).click();
  await expect(panel).toHaveCount(0);
  expect(await page.evaluate(()=>(window as unknown as {__mcpHelpCalls:string[]}).__mcpHelpCalls)).toEqual([
    'initialize','notifications/initialized','tools/list','initialize','notifications/initialized','tools/list',
  ]);
  expect(posts).toEqual([]);
});
