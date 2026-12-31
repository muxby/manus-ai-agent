import { expect, test } from '@playwright/test';
import { localOllamaEndpoint } from '../../src/providers/localOllama';

const app=process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
const origin=new URL(app).origin;
const real=process.env.MANUS_REAL_DIGEST_TEST==='1';
if(real && (!process.env.MANUS_REAL_OLLAMA_ENDPOINT || !process.env.MANUS_TEST_BASE_URL ||
  !['localhost','127.0.0.1','[::1]'].includes(new URL(app).hostname)))
  throw Error('Real digest acceptance requires explicit isolated loopback app and Ollama endpoints.');
const endpoint=real?localOllamaEndpoint(process.env.MANUS_REAL_OLLAMA_ENDPOINT):'http://127.0.0.1:11998';
const model=real?'qwen2.5:1.5b':'session-digest-wire-fixture';
test.use({serviceWorkers:'block'});
test('session digest: ordinary composer sends scoped older evidence after enrollment and reload',async({page},info)=>{
  test.setTimeout(real?180_000:65_000);
  const wire:Array<Array<{role:string;content:string}>>=[], unexpected:string[]=[];
  const reply='MINT-7342';
  const receipts:Promise<{ok:boolean;model?:string;promptTokens?:number;generatedTokens?:number}>[]=[];
  if(real)page.on('response',response=>{
    if(response.url()!==endpoint+'/api/chat'||response.request().method()!=='POST')return;
    receipts.push((async()=>{
      try{
        const bytes=await response.body();if(!response.ok()||bytes.length>256*1024)return {ok:false};
        const terminal=bytes.toString('utf8').trim().split('\n').map(line=>JSON.parse(line)).findLast(row=>row.done===true);
        if(!terminal || terminal.model!==model)return {ok:false};
        const count=(n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0?n:undefined;
        return {ok:true,model:terminal.model,promptTokens:count(terminal.prompt_eval_count),generatedTokens:count(terminal.eval_count)};
      }catch{return {ok:false};}
    })());
  });
  await page.context().route('**/*',async route=>{
    const req=route.request(), url=new URL(req.url());
    if(url.origin===origin && ['GET','HEAD'].includes(req.method())&&!/^\/api(?:\/|$)/.test(url.pathname))return route.continue();
    if(url.origin===endpoint && ['/api/chat','/api/tags'].includes(url.pathname)){
      const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
      if(req.method()==='OPTIONS')return real?route.continue():route.fulfill({headers,status:204});
      if(req.method()==='GET' && url.pathname==='/api/tags')return real?route.continue():route.fulfill({headers,json:{models:[{name:model}]}});
      if(req.method()==='POST' && url.pathname==='/api/chat'){
        const data=req.postDataJSON(); expect(data.model).toBe(model);wire.push(data.messages);
        return real?route.continue():route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
          JSON.stringify({done:false,message:{role:'assistant',content:'Final Answer: '+reply}})+'\n'+JSON.stringify({done:true})+'\n'});
      }
    }
    unexpected.push(url.origin+url.pathname); return route.abort();
  });
  await page.addInitScript(({endpoint,model})=>{
    if(localStorage.getItem('digest-test-seeded'))return;
    const now=Date.now()-50000;
    const session='session_digest_demo',other='session_other_demo';
    const scope=JSON.stringify(['manus-recipient-v2','ollama',model,endpoint,'']);
    function pair(task:string,q:string,a:string,idx:number,privateFileTask?:true){
      return [{id:'q_'+task,taskId:task,source:'composer',role:'user',content:q,timestamp:now+idx*2,privateFileTask},
        {id:'a_'+task,taskId:task,source:'agent',role:'assistant',digestSource:'ordinary-chat/v1',content:a,timestamp:now+idx*2+1,conversationScope:scope,privateFileTask}];
    }
    const seed=(key:string,state:object)=>localStorage.setItem(key,JSON.stringify({state,version:0}));
    seed('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model,baseUrl:endpoint,maxTokens:256,temperature:0},providerAccessPoints:{ollama:endpoint}});
    seed('manus-agent-store',{sessions:[{id:session,title:'Astronomy journal',status:'completed',timestamp:now},
      {id:other,title:'Other journal',status:'completed',timestamp:now+1}],currentSessionId:session});
    seed('manus-transcript-store',{messagesBySession:{
      [session]:[...pair('evidence','Where is the telescope locker code recorded?','The telescope locker code is MINT-7342.',0),
        ...pair('sensitive','Where is the private file?','EXCLUDED-FILE-FIXTURE',1,true),
        ...['Flowers','Cakes','Shoes','Postcards'].flatMap((label,i)=>pair('recent_'+i,'Discuss '+label+'.','A short reply about '+label+'.',i+2))],
      [other]:pair('evidence','What is the telescope locker code?','EXCLUDED-OTHER-SESSION',0)
    },eventsBySession:{},summariesBySession:{}});
    localStorage.setItem('digest-test-seeded','1');
  },{endpoint,model});
  await page.goto(app);
  const settings=async()=>{
    await page.getByRole('button',{name:'Application settings',exact:true}).click();
    await page.getByRole('button',{name:'Memory & Storage',exact:true}).click();
  };
  await settings();
  const panel=page.getByRole('group',{name:'Session recall'});
  const enroll=panel.getByRole('button',{name:'Enable this session’s local digest'});
  await enroll.dispatchEvent('click');await expect(panel.getByRole('status')).toContainText('off');
  await enroll.click();
  await expect(panel.getByRole('status')).toContainText('on');
  await page.getByRole('button',{name:'Back to workspace'}).click();
  await page.reload();
  const compose=page.getByPlaceholder('Describe your next objective...');
  await compose.fill('Using the earlier conversation only, what is the telescope locker code? Answer with just the code. Do not call any tools.');
  await compose.press('Enter');
  await expect.poll(()=>wire.length,{timeout:real?120000:20000}).toBeGreaterThan(0);
  expect(wire[0]).toContainEqual({role:'assistant',content:'[Earlier answer, excerpt] The telescope locker code is MINT-7342.'});
  expect(JSON.stringify(wire)).not.toMatch(/EXCLUDED-FILE|EXCLUDED-OTHER|q_evidence/);
  await expect.poll(async()=>page.evaluate(()=>{
    const raw=JSON.parse(localStorage.getItem('manus-transcript-store')!);
    return raw.state.messagesBySession.session_digest_demo.filter((m:{id:string;role:string})=>m.role==='assistant'&&m.id.startsWith('msg_')).at(-1)?.content ?? '';
  }),{timeout:real?150000:20000}).toContain(reply);
  expect(unexpected).toEqual([]);
  await settings();
  await expect(panel.getByRole('status')).toContainText('revision 1');
  const excerpts=panel.getByRole('region',{name:'Retained session excerpts'});
  await expect(excerpts).toHaveCount(0);
  await panel.getByRole('button',{name:'Review retained excerpts'}).click();
  await expect(excerpts.getByText('Answer: The telescope locker code is MINT-7342.',{exact:true})).toBeVisible();
  await excerpts.getByRole('button',{name:'Suppress this older turn'}).click();
  await expect(excerpts).toHaveCount(0);
  await page.getByRole('button',{name:'Back to workspace'}).click();await page.reload();
  const before=wire.length;
  await compose.fill('/text Which telescope locker did we discuss?');await compose.press('Enter');
  await expect.poll(()=>wire.length,{timeout:real?120000:20000}).toBeGreaterThan(before);
  expect(wire[before].some(m=>m.content==='[Earlier answer, excerpt] The telescope locker code is MINT-7342.')).toBe(false);
  await expect.poll(async()=>page.evaluate(()=>{
    const raw=JSON.parse(localStorage.getItem('manus-transcript-store')!);
    return raw.state.messagesBySession.session_digest_demo.filter((m:{id:string;role:string})=>m.role==='assistant'&&m.id.startsWith('msg_')).length;
  }),{timeout:real?150000:20000}).toBe(2);
  await settings();await panel.getByRole('button',{name:'Turn off and delete session digest'}).click();
  await expect(panel.getByRole('status')).toContainText('off');
  const leftovers=await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('manus-session-digest/')));
  expect(leftovers).toEqual([]);
  expect(JSON.stringify(wire)).not.toMatch(/EXCLUDED-FILE|EXCLUDED-OTHER|q_evidence/);
  expect(unexpected).toEqual([]);
  if(real){
    const runs=await Promise.all(receipts);expect(runs.length).toBe(wire.length);expect(runs.every(r=>r.ok)).toBe(true);
    await info.attach('synthetic-session-recall-actual-provider.json',{contentType:'application/json',body:JSON.stringify({
      realProviderResponse:true,model,firstWireIncludesVerifiedOlderExcerpt:true,firstAnswerContainsExpectedSyntheticCode:true,
      laterWireOmitsSuppressedExcerpt:true,noOtherSessionOrPrivateFileData:true,unexpectedNetworkRequests:unexpected.length,
      remainingStorageKeys:leftovers.length,providerTerminalRecords:runs,
    },null,2)});
  }
});
