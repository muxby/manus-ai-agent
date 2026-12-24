import { expect,test } from '@playwright/test';

const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
const origin=new URL(url).origin;
test('actual tag filters, validated local rename and empty label copy stay consistent on reload',async({page})=>{
  const modelRequests:string[]=[];
  await page.route('**/*',route=>{
    const req=route.request(),target=new URL(req.url());
    if(target.origin===origin)return route.continue();
    if(req.method()==='POST')modelRequests.push(target.origin);
    return route.abort();
  });
  await page.addInitScript(()=>{
    const seed=(key:string,state:object)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify({state,version:0}));};
    const now=Date.now();
    const first={id:'session_1700000000001',title:'Café networking',tags:['Research','Coding'],status:'idle',favorite:true,timestamp:now};
    const second={id:'session_1700000000002',title:'Network code',tags:['Research'],status:'idle',timestamp:now-1000};
    const third={id:'session_1700000000003',title:'Research notes',tags:['Research Lab','Coding'],status:'completed',timestamp:now-2000};
    seed('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'anthropic',model:'claude-3-5-sonnet-20241022',maxTokens:4096,temperature:0.7}});
    seed('manus-agent-store',{sessions:[first,second,third],currentSessionId:first.id});
    seed('manus-transcript-store',{messagesBySession:{[first.id]:[
      {id:'original-msg',role:'user',content:'ORIGINAL-SYNTHETIC-CHAT-MESSAGE',source:'composer',timestamp:now},
    ]},eventsBySession:{},summariesBySession:{}});
    seed('manus-workspace-index',{documents:[
      {id:'session:'+first.id,source:'session',sessionId:first.id,title:first.title,content:'ORIGINAL-SYNTHETIC-CHAT-MESSAGE',updatedAt:now},
      {id:'memory:independent',source:'memory',title:'Independent note',content:'SYNTHETIC-NOTE-CONTENT',updatedAt:now},
    ]});
  });
  await page.goto(url);
  const search=page.getByPlaceholder('Search sessions...');
  const tags=page.getByRole('group',{name:'Session tag filters'});
  const research=tags.getByRole('button',{name:'Filter by tag Research',exact:true});
  const coding=tags.getByRole('button',{name:'Filter by tag Coding',exact:true});
  const row=page.locator('[data-session-id="session_1700000000001"]');
  const workspace=page.locator('.workspace-stage');
  await expect(page.getByText('3 of 3 sessions',{exact:true})).toBeVisible();
  await expect(workspace.getByRole('heading',{name:'Café networking',exact:true})).toBeVisible();
  await expect(page.getByText('ORIGINAL-SYNTHETIC-CHAT-MESSAGE',{exact:true})).toBeVisible();
  await search.fill('network coding');
  await expect(page.getByText('1 of 3 sessions',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Clear filters',exact:true}).click();
  await research.click();
  await coding.click();
  await expect(search).toHaveValue('');
  await expect(research).toHaveAttribute('aria-pressed','true');
  await expect(coding).toHaveAttribute('aria-pressed','true');
  await expect(page.getByText('1 of 3 sessions',{exact:true})).toBeVisible();
  await expect(row).toBeVisible();
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await expect(page.getByText('0 of 3 sessions',{exact:true})).toBeVisible();
  await expect(page.getByText('No matches',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Clear filters',exact:true}).click();
  await expect(research).toHaveAttribute('aria-pressed','false');
  await expect(coding).toHaveAttribute('aria-pressed','false');
  await expect(page.getByText('3 of 3 sessions',{exact:true})).toBeVisible();

  await row.hover();
  await row.getByTitle('Session options').click();
  await page.getByRole('button',{name:'Rename',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Rename session'});
  const input=dialog.getByRole('textbox');
  const rename=dialog.getByRole('button',{name:'Rename',exact:true});
  await input.fill('a'.repeat(121));
  await expect(dialog.getByRole('alert')).toContainText('120 UTF-8 bytes');
  await expect(rename).toBeDisabled();
  await input.fill('Renamed café');
  await rename.click();
  await expect(dialog).toHaveCount(0);
  await expect(row.getByText('Renamed café',{exact:true})).toBeVisible();
  await expect(workspace.getByRole('heading',{name:'Renamed café',exact:true})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>{
    const docs=JSON.parse(localStorage.getItem('manus-workspace-index')!).state.documents;
    const rec=docs.find((d:any)=>d.id==='session:session_1700000000001');
    return rec?.title;
  })).toBe('Renamed café');

  await row.hover();
  await row.getByTitle('Session options').click();
  await page.getByRole('button',{name:'New empty copy',exact:true}).click();
  await expect(workspace.getByRole('heading',{name:'Renamed café (empty copy)',exact:true})).toBeVisible();
  await expect(workspace.getByText('ORIGINAL-SYNTHETIC-CHAT-MESSAGE',{exact:true})).toHaveCount(0);
  const saved=await page.evaluate(()=>{
    const app=JSON.parse(localStorage.getItem('manus-agent-store')!).state;
    const transcript=JSON.parse(localStorage.getItem('manus-transcript-store')!).state;
    const docs=JSON.parse(localStorage.getItem('manus-workspace-index')!).state.documents;
    const original=app.sessions.find((s:any)=>s.id==='session_1700000000001');
    const copy=app.sessions.find((s:any)=>s.id===app.currentSessionId);
    return {original,copy,copyMessages:transcript.messagesBySession[copy.id]||[],
      originalMessages:transcript.messagesBySession[original.id],
      note:docs.find((d:any)=>d.id==='memory:independent')};
  });
  expect(saved.original.title).toBe('Renamed café');
  expect(saved.copy).toMatchObject({title:'Renamed café (empty copy)',tags:['Research','Coding'],status:'idle',favorite:false});
  expect(saved.copy.id).not.toBe(saved.original.id);
  expect(saved.copyMessages).toEqual([]);
  expect(saved.originalMessages[0].content).toBe('ORIGINAL-SYNTHETIC-CHAT-MESSAGE');
  expect(saved.note).toMatchObject({title:'Independent note',content:'SYNTHETIC-NOTE-CONTENT'});
  await page.reload();
  await expect(workspace.getByRole('heading',{name:'Renamed café (empty copy)',exact:true})).toBeVisible();
  await expect(workspace.getByText('ORIGINAL-SYNTHETIC-CHAT-MESSAGE',{exact:true})).toHaveCount(0);
  await page.locator('[data-session-id="session_1700000000001"]').click();
  await expect(workspace.getByRole('heading',{name:'Renamed café',exact:true})).toBeVisible();
  await expect(workspace.getByText('ORIGINAL-SYNTHETIC-CHAT-MESSAGE',{exact:true})).toBeVisible();
  expect(modelRequests).toEqual([]);
});
