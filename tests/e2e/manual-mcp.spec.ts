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


/** Exact synthetic page-only transport. Both context and page guards are
 * installed before navigation. No model/server is started or contacted. */
async function openSuggestionFixture(page:import('@playwright/test').Page){
  const app=new URL(process.env.MANUS_TEST_BASE_URL||'http://localhost:3000');
  const mcp='http://127.0.0.1:11982/mcp',ollama='http://127.0.0.1:11983',model='qwen2.5:1.5b';
  const modelRequests:Array<{method:string;body:string|null;headers:Record<string,string>}>=[],mcpRequests:string[]=[],blocked:string[]=[],staticReads:string[]=[];
  const fixture={
    permitGet:false,permitPost:false,permitManual:false,remote:false,schemaKind:'scalar' as 'scalar'|'enum'|'number',replyContent:'{"label":"SUGGESTION_RESULT_CANARY","count":3,"active":true}',
    holdGet:false,holdPost:false,waiting:undefined as undefined|(()=>void),release:undefined as undefined|(()=>void),
  };
  page.on('close',()=>fixture.release?.());
  function staticRequest(request:import('@playwright/test').Request){
    const url=new URL(request.url());
    let path:string;try{path=decodeURIComponent(url.pathname);}catch{return false;}
    return url.origin===app.origin&&['GET','HEAD'].includes(request.method())&&!/^\/+api(?:\/|$)/i.test(path)&&!path.includes('%');
  }
  const reject=(route:import('@playwright/test').Route)=>{
    blocked.push(route.request().method()+' '+new URL(route.request().url()).origin+new URL(route.request().url()).pathname);
    return route.abort();
  };
  await page.context().route('**/*',route=>{if(!staticRequest(route.request()))return reject(route);staticReads.push(route.request().url());return route.continue();});
  const cors={'Access-Control-Allow-Origin':app.origin,'Access-Control-Allow-Methods':'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':'Content-Type, Accept, MCP-Session-Id, MCP-Protocol-Version','Access-Control-Expose-Headers':'MCP-Session-Id'};
  let session=0;
  await page.route('**/*',async route=>{
    const request=route.request(),url=request.url(),method=request.method();
    if(staticRequest(request))return route.fallback();
    if(url===mcp){
      if(method==='OPTIONS')return route.fulfill({status:204,headers:cors});
      if(method!=='POST')return reject(route);
      const rpc=JSON.parse(request.postData()||'null');mcpRequests.push(rpc.method);
      const reply=(result:unknown,extra:Record<string,string>={})=>route.fulfill({status:200,headers:{...cors,...extra},json:{jsonrpc:'2.0',id:rpc.id,result}});
      if(rpc.method==='initialize')return reply({protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'PRIVATE_SERVER_CANARY',version:'PRIVATE_VERSION_CANARY'}},{'MCP-Session-Id':'suggestion-fixture-'+(++session)});
      if(rpc.method==='notifications/initialized')return route.fulfill({status:202,headers:cors});
      if(rpc.method==='tools/list')return reply({tools:[{name:'PRIVATE_TOOL_CANARY',description:'PRIVATE_DESCRIPTION_CANARY',
        annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},inputSchema:{type:'object',
          properties:{label:fixture.schemaKind==='number'?{type:'number'}:{type:'string',maxLength:60,description:'PRIVATE_FIELD_DESCRIPTION_CANARY',...(fixture.schemaKind==='enum'?{enum:['PRIVATE_ENUM_CANARY']}: {})},count:{type:'integer',minimum:0,maximum:10},active:{type:'boolean'}},
          required:['label','count'],additionalProperties:false}}]});
      if(rpc.method==='tools/call'&&fixture.permitManual){
        expect(rpc.params).toEqual({name:'PRIVATE_TOOL_CANARY',arguments:JSON.parse(fixture.replyContent)});
        return reply({content:[{type:'text',text:'MANUAL_RESULT_CANARY'}],isError:false});
      }
      return reject(route);
    }
    if(url===ollama+'/api/tags'||url===ollama+'/api/chat'){
      const isGet=url.endsWith('/api/tags');
      if(isGet?!fixture.permitGet:!fixture.permitPost)return reject(route);
      if(method==='OPTIONS')return route.fulfill({status:204,headers:cors});
      if(isGet?method!=='GET':method!=='POST')return reject(route);
      if(isGet){fixture.permitGet=false;if(fixture.remote)fixture.permitPost=false;}else fixture.permitPost=false;
      const headers=await request.allHeaders();
      modelRequests.push({method,body:request.postData(),headers});
      if(method==='GET'&&fixture.holdGet||method==='POST'&&fixture.holdPost){
        const wait=new Promise<void>(resolve=>{fixture.release=resolve;});fixture.waiting?.();await wait;
      }
      try{
        if(method==='GET')await route.fulfill({status:200,headers:cors,json:{models:[{name:model,model,...(fixture.remote?{remote_host:'https://outside.invalid'}:{})}]}});
        else await route.fulfill({status:200,headers:cors,json:{model,done:true,done_reason:'stop',message:{role:'assistant',content:fixture.replyContent}}});
      }catch{/* The exact request may have been aborted while parked. */}
      return;
    }
    return reject(route);
  });
  await page.addInitScript(({mcp,ollama,model})=>{
    if(sessionStorage.getItem('mcp-suggestion-initialized'))return;
    sessionStorage.setItem('mcp-suggestion-initialized','yes');
    localStorage.clear();
    const state=(key:string,value:unknown)=>localStorage.setItem(key,JSON.stringify({state:value,version:0}));
    state('ai-agent-settings',{onboarding_complete:true,shownTips:[],modelConfig:{provider:'ollama',model,maxTokens:2048,temperature:0},
      providerAccessPoints:{ollama},fallbackProviderIds:['google','openai']});
    state('manus-agent-store',{currentSessionId:'suggestion_a',sessions:[
      {id:'suggestion_a',title:'PRIVATE_SESSION_TITLE_CANARY',timestamp:Date.now(),status:'idle'},
      {id:'suggestion_b',title:'Other session',timestamp:Date.now()-1,status:'idle'},
    ]});
    localStorage.setItem('manus-composer-draft-v2:session:suggestion_a','PRIVATE_DRAFT_CANARY');
    state('manus-transcript-store',{messagesBySession:{suggestion_a:[{id:'synthetic-message',role:'user',content:'PRIVATE_HISTORY_CANARY',sessionId:'suggestion_a',timestamp:Date.now()}]},eventsBySession:{}});
    localStorage.setItem('manus-local-mcp-v1',JSON.stringify([{name:'PRIVATE_SAVED_LABEL_CANARY',endpoint:mcp}]));
  },{mcp,ollama,model});
  const open=async()=>{
    await page.getByRole('button',{name:'Application settings'}).click();
    await page.getByRole('button',{name:'MCP Servers',exact:true}).click();
    await page.getByRole('button',{name:'Test and discover PRIVATE_SAVED_LABEL_CANARY',exact:true}).click();
    await page.getByRole('button',{name:'Prepare manual call',exact:true}).click();
  };
  await page.goto(app.href);await open();expect(staticReads.length).toBeGreaterThan(0);
  const panel=page.getByRole('group',{name:'Manual local MCP tool'}),suggest=panel.getByRole('group',{name:'Local AI argument suggestion'});
  const input=suggest.getByLabel('Suggestion objective'),review=suggest.getByRole('button',{name:'Review local model request',exact:true});
  const send=suggest.getByRole('button',{name:'Send reviewed request to Ollama once',exact:true});
  const body=suggest.getByLabel('Exact local model request body');
  const use=suggest.getByRole('button',{name:'Use validated suggestion',exact:true});
  const result=suggest.getByLabel('Validated suggested arguments');
  const args=panel.getByLabel('Tool arguments (JSON)');
  const reviewObjective=async(text='Suggest a synthetic label with count 3')=>{await input.fill(text);await review.click();await expect(body).toBeVisible();};
  const confirm=async()=>{fixture.permitGet=true;fixture.permitPost=true;await send.click();};
  const snapshot=()=>page.evaluate(()=>({
    transcript:localStorage.getItem('manus-transcript-store'),
    queue:localStorage.getItem('manus-task-queue-store'),
    draft:localStorage.getItem('manus-composer-draft-v2:session:suggestion_a'),
    approvals:localStorage.getItem('manus-approval-store'),
  }));
  return {fixture,app,mcp,ollama,model,modelRequests,mcpRequests,blocked,open,panel,suggest,input,review,send,body,use,result,args,reviewObjective,confirm,snapshot};
}

test.describe('reviewed local MCP suggestion',()=>{
test.use({serviceWorkers:'block'});
test('local MCP suggestion requires exact model review, then copies arguments without trusting or running MCP',async({page})=>{
  const f=await openSuggestionFixture(page);
  const before=await f.snapshot();
  await f.reviewObjective('OBJECTIVE_ONLY_CANARY: a synthetic label and count 3');
  const exact=await f.body.textContent();expect(exact).not.toBeNull();
  expect(exact).not.toMatch(/PRIVATE_|127\.0\.0\.1|MANUAL_RESULT_CANARY/);
  const payload=JSON.parse(exact!);
  expect(payload).toMatchObject({model:f.model,stream:false,options:{temperature:0,num_predict:512}});
  expect(JSON.parse(payload.messages[1].content).objective).toBe('OBJECTIVE_ONLY_CANARY: a synthetic label and count 3');
  expect(payload.format).toEqual({type:'object',additionalProperties:false,required:['count','label'],
    properties:{active:{type:'boolean'},count:{type:'integer',minimum:0,maximum:10},label:{type:'string',minLength:0,maxLength:60}}});
  expect(f.modelRequests).toEqual([]);
  // A script-generated click is not the user's confirmation.
  await f.send.evaluate(button=>(button as HTMLButtonElement).click());
  await expect(f.body).toBeVisible();expect(f.modelRequests).toEqual([]);
  await f.suggest.getByRole('button',{name:'Do not send suggestion request'}).click();
  await expect(f.body).toHaveCount(0);expect(f.modelRequests).toEqual([]);
  await f.review.click();await expect(f.body).toHaveText(exact!);
  await f.confirm();
  await expect(f.result).toBeVisible();
  expect(f.modelRequests.map(r=>[r.method,r.body])).toEqual([['GET',null],['POST',exact]]);
  expect(f.modelRequests.every(r=>!r.headers.cookie&&!r.headers.authorization&&!r.headers.referer)).toBe(true);
  expect(f.mcpRequests).toEqual(['initialize','notifications/initialized','tools/list']);
  await expect(f.args).toHaveValue('{}');
  await expect(f.panel.getByRole('button',{name:'Run approved call once'})).toHaveCount(0);
  expect(await f.snapshot()).toEqual(before);
  await f.use.evaluate(button=>(button as HTMLButtonElement).click());
  await expect(f.args).toHaveValue('{}');
  await f.use.click();
  await expect(f.args).toHaveValue(JSON.stringify({active:true,count:3,label:'SUGGESTION_RESULT_CANARY'},null,2));
  await expect(f.panel.getByRole('button',{name:'Run approved call once'})).toHaveCount(0);
  expect(f.mcpRequests).toEqual(['initialize','notifications/initialized','tools/list']);
  expect(await f.snapshot()).toEqual(before);
  expect(await page.evaluate(()=>JSON.stringify(Object.entries(localStorage)))).not.toMatch(/OBJECTIVE_ONLY_CANARY|SUGGESTION_RESULT_CANARY|MANUAL_RESULT_CANARY/);
  await f.panel.getByRole('button',{name:'Validate and preview call'}).click();
  const run=f.panel.getByRole('button',{name:'Run approved call once'});
  await expect(run).toBeDisabled();
  await f.panel.getByRole('checkbox').check();
  f.fixture.permitManual=true;await run.click();
  await expect(f.panel.getByLabel('Actual MCP tool result')).toContainText('MANUAL_RESULT_CANARY');
  expect(f.mcpRequests).toEqual(['initialize','notifications/initialized','tools/list','initialize','notifications/initialized','tools/list','tools/call']);
  expect(f.modelRequests).toHaveLength(2);
  expect(await f.snapshot()).toEqual(before);expect(f.blocked).toEqual([]);
  await page.reload();await f.open();await expect(f.args).toHaveValue('{}');await expect(f.result).toHaveCount(0);
  expect(f.modelRequests).toHaveLength(2);expect(f.blocked).toEqual([]);
});

test('local MCP suggestion refuses remote and invalid replies, and revokes a cancelled or edited pending review',async({page})=>{
  const f=await openSuggestionFixture(page);
  const initial=await f.snapshot();
  f.fixture.remote=true;await f.reviewObjective();await f.confirm();
  await expect(f.suggest.getByRole('status')).toContainText('not uniquely listed');
  expect(f.modelRequests.map(r=>r.method)).toEqual(['GET']);
  await expect(f.result).toHaveCount(0);await expect(f.args).toHaveValue('{}');
  f.fixture.remote=false;f.fixture.replyContent='{"label":"a","label":"b","count":3}';
  await f.review.click();await f.confirm();await expect(f.suggest.getByRole('status')).toContainText('invalid or unsupported');
  await expect(f.result).toHaveCount(0);
  expect(f.modelRequests.map(r=>r.method)).toEqual(['GET','GET','POST']);
  f.fixture.replyContent='{"label":"SUGGESTION_RESULT_CANARY","count":3,"active":true}';
  f.fixture.holdGet=true;
  const heldGet=new Promise<void>(resolve=>{f.fixture.waiting=resolve;});
  await f.review.click();await f.confirm();await heldGet;
  await f.suggest.getByRole('button',{name:'Cancel suggestion'}).click();
  f.fixture.holdGet=false;f.fixture.permitPost=false;f.fixture.release?.();
  await expect(f.suggest.getByRole('status')).toContainText('cancelled locally');
  await expect(f.result).toHaveCount(0);expect(f.modelRequests.map(r=>r.method)).toEqual(['GET','GET','POST','GET']);
  f.fixture.holdPost=true;
  const heldPost=new Promise<void>(resolve=>{f.fixture.waiting=resolve;});
  await f.review.click();await f.confirm();await heldPost;
  await f.input.fill('New objective invalidates the old request');
  f.fixture.holdPost=false;f.fixture.release?.();
  await expect(f.result).toHaveCount(0);await expect(f.use).toHaveCount(0);
  await expect(f.args).toHaveValue('{}');
  expect(f.mcpRequests).toEqual(['initialize','notifications/initialized','tools/list']);
  expect(await f.snapshot()).toEqual(initial);expect(f.blocked).toEqual([]);
});

test('local MCP suggestion cannot reuse approval across primary-model or session ABA, inventory removal, or manual edits',async({page})=>{
  const f=await openSuggestionFixture(page);
  await f.reviewObjective();
  // Same text after two synchronous preference changes is a different review.
  await page.evaluate(async()=>{
    const mod='/src/store/useSettingsStore.ts';const {useSettingsStore}=await import(mod);
    const settings=useSettingsStore.getState();const previous=settings.modelConfig.model;
    settings.setModelConfig({model:'other:latest'});settings.setModelConfig({model:previous});
  });
  await expect(f.body).toHaveCount(0);expect(f.modelRequests).toEqual([]);
  await f.review.click();await expect(f.body).toBeVisible();
  await page.evaluate(async()=>{
    const mod='/src/store/useAgentStore.ts';const {useAgentStore}=await import(mod);
    const state=useAgentStore.getState();state.setCurrentSession('suggestion_b');state.setCurrentSession('suggestion_a');
  });
  await expect(f.body).toHaveCount(0);expect(f.modelRequests).toEqual([]);
  // A request already in flight cannot publish a result after an ABA of the
  // selected endpoint, even when the same final address is restored.
  f.fixture.holdPost=true;const oldPost=new Promise<void>(resolve=>{f.fixture.waiting=resolve;});
  await f.review.click();await f.confirm();await oldPost;
  await page.evaluate(async()=>{
    const mod='/src/store/useSettingsStore.ts';const {useSettingsStore}=await import(mod);
    const settings=useSettingsStore.getState();const previous=settings.providerAccessPoints.ollama;
    settings.setProviderAccessPoint('ollama','http://127.0.0.1:11984');settings.setProviderAccessPoint('ollama',previous);
  });
  f.fixture.holdPost=false;f.fixture.release?.();
  await expect(f.result).toHaveCount(0);await expect(f.args).toHaveValue('{}');
  expect(f.modelRequests).toHaveLength(2);
  // A returned result belongs to its exact selected inventory. A separate
  // tab removes the metadata; no old suggestion can be copied on re-add.
  await f.review.click();await f.confirm();await expect(f.result).toBeVisible();
  const other=await page.context().newPage();
  try{
    const fixtureUrl=f.app.origin+'/suggestion-storage-test';
    await other.route('**/*',r=>{if(r.request().url()===fixtureUrl&&r.request().method()==='GET')return r.fulfill({contentType:'text/html',body:'<!doctype html><title>Storage fixture</title><link rel="icon" href="data:,">'});f.blocked.push(r.request().method()+' '+new URL(r.request().url()).pathname);return r.abort();});
    await other.goto(fixtureUrl);
    await other.evaluate(()=>localStorage.removeItem('manus-local-mcp-v1'));
    await expect(f.panel).toHaveCount(0);
  }finally{await other.close();}
  expect(f.mcpRequests).toEqual(['initialize','notifications/initialized','tools/list']);
  expect(f.modelRequests).toHaveLength(4);
  await page.getByRole('button',{name:'Add MCP endpoint'}).click();
  await page.getByLabel('Server label').fill('PRIVATE_SAVED_LABEL_CANARY');
  await page.getByLabel('Local MCP endpoint').fill(f.mcp);
  await page.getByRole('button',{name:'Save MCP endpoint'}).click();
  await page.getByRole('button',{name:'Test and discover PRIVATE_SAVED_LABEL_CANARY'}).click();
  await page.getByRole('button',{name:'Prepare manual call'}).click();
  await expect(f.args).toHaveValue('{}');await expect(f.use).toHaveCount(0);
  f.fixture.holdPost=true;const held=new Promise<void>(resolve=>{f.fixture.waiting=resolve;});
  await f.reviewObjective();await f.confirm();await held;
  await f.args.fill('{"label":"manual edit","count":9}');
  f.fixture.holdPost=false;f.fixture.release?.();
  await expect(f.args).toHaveValue('{"label":"manual edit","count":9}');
  await expect(f.suggest).toHaveCount(0);
  await expect(f.panel.getByRole('button',{name:'Run approved call once'})).toHaveCount(0);
  expect(f.mcpRequests.filter(method=>method==='tools/call')).toHaveLength(0);
  expect(f.modelRequests).toHaveLength(6);expect(f.blocked).toEqual([]);
  await page.getByRole('button',{name:'Back to workspace'}).click();
  await f.open();await expect(f.args).toHaveValue('{}');await expect(f.result).toHaveCount(0);
  expect(f.modelRequests).toHaveLength(6);
});

test('same-view raw settings or inventory changes, unsupported contracts and Close cannot authorize a suggestion',async({page})=>{
  const f=await openSuggestionFixture(page);
  await f.reviewObjective();
  const priorSettings=await page.evaluate(()=>{
    const original=localStorage.getItem('ai-agent-settings')!;
    const saved=JSON.parse(original);saved.state.modelConfig.model='other:latest';
    localStorage.setItem('ai-agent-settings',JSON.stringify(saved));return original;
  });
  // A same-document Storage write does not emit the cross-tab event. The
  // direct read must catch the stale reviewed recipient before any request.
  await f.confirm();await expect(f.suggest.getByRole('status')).toContainText('review is no longer current');
  expect(f.modelRequests).toEqual([]);f.fixture.permitGet=false;f.fixture.permitPost=false;
  await page.evaluate(raw=>localStorage.setItem('ai-agent-settings',raw),priorSettings);
  await f.review.click();await expect(f.body).toBeVisible();
  const priorInventory=await page.evaluate(()=>{
    const original=localStorage.getItem('manus-local-mcp-v1')!;localStorage.setItem('manus-local-mcp-v1','[]');return original;
  });
  await f.confirm();await expect(f.suggest.getByRole('status')).toContainText('review is no longer current');
  expect(f.modelRequests).toEqual([]);f.fixture.permitGet=false;f.fixture.permitPost=false;
  await page.evaluate(raw=>localStorage.setItem('manus-local-mcp-v1',raw),priorInventory);
  const discoverAgain=async()=>{
    await page.getByRole('button',{name:'Test and discover PRIVATE_SAVED_LABEL_CANARY',exact:true}).click();
    await page.getByRole('button',{name:'Prepare manual call',exact:true}).click();
  };
  await discoverAgain();
  f.fixture.holdGet=true;const waiting=new Promise<void>(resolve=>{f.fixture.waiting=resolve;});
  await f.reviewObjective();await f.confirm();await waiting;
  await f.panel.getByRole('button',{name:'Close manual call'}).click();
  await expect(f.panel).toHaveCount(0);
  f.fixture.holdGet=false;f.fixture.permitPost=false;f.fixture.release?.();
  await page.getByRole('button',{name:'Prepare manual call',exact:true}).click();
  await expect(f.args).toHaveValue('{}');await expect(f.result).toHaveCount(0);
  expect(f.modelRequests.map(r=>r.method)).toEqual(['GET']);
  for(const kind of ['enum','number'] as const){
    f.fixture.schemaKind=kind;await discoverAgain();
    await expect(f.suggest).toHaveCount(0);
    await expect(f.panel.getByText(/AI suggestion is unavailable for this contract/)).toBeVisible();
    await expect(f.panel.getByRole('button',{name:'Validate and preview call'})).toBeVisible();
  }
  expect(f.mcpRequests.filter(method=>method==='tools/call')).toHaveLength(0);
  expect(f.modelRequests.map(r=>r.method)).toEqual(['GET']);expect(f.blocked).toEqual([]);
});
});
