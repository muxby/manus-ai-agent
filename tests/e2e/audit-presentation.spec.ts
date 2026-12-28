import { expect,test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
const url=process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
test('audit details and both downloads expose only origin and recorded synthetic counts',async({page})=>{
  await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
  await page.goto(url); await page.getByRole('button',{name:/skip setup/i}).click();
  await page.getByRole('button',{name:'Application settings'}).click();
  await page.getByRole('button',{name:'Audit Log',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Local Activity Log'})).toBeVisible();
  const csv=page.getByRole('button',{name:'Export CSV'}), summary=page.getByRole('button',{name:'Activity summary'});
  await expect(csv).toBeDisabled();await expect(summary).toBeDisabled();
  // Local fixture calls the same event writer that actual tools call; no network/file tool is executed.
  await page.evaluate(async()=>{
    const modulePath='/src/agent-core/security/audit.ts';
    const {auditService}=await import(modulePath);
    await auditService.writeLog({event_type:'network:blocked',actor:'agent',success:false,
      url:'https://account:private-marker@example.test:8443/secret/private-marker?token=private-marker#private-marker',
      file_path:'/class/private-marker',details:{fixture:'private-marker'}});
  });
  await expect(page.getByRole('cell',{name:'https://example.test:8443',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Details',exact:true}).click();
  await expect(page.getByText('No additional details recorded.')).toBeVisible();
  expect(await page.locator('main').count() ? await page.locator('main').innerText() : await page.locator('body').innerText()).not.toContain('private-marker');
  for(const [button,contains] of [[csv,'https://example.test:8443'],[summary,'Blocked network events: 1']] as const) {
    const done=page.waitForEvent('download');await button.click();const download=await done;
    const data=await readFile((await download.path())!,'utf8');
    expect(data).toContain(contains);expect(data).not.toContain('private-marker');expect(data).not.toContain('/secret/');
  }
});

test('attachment audit event and status labels stay readable in exact order at constrained widths',async({page})=>{
  await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
  await page.setViewportSize({width:1720,height:980});
  await page.goto(url); await page.getByRole('button',{name:/skip setup/i}).click();
  await page.getByRole('button',{name:'Application settings'}).click();
  await page.getByRole('button',{name:'Audit Log',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Local Activity Log'})).toBeVisible();
  // Six fixed, sanitized events simulate the two denials and one successful
  // read observed by the native oracle. No file or model access takes place.
  await page.evaluate(async()=>{
    const modulePath='/src/agent-core/security/audit.ts';
    const {auditService}=await import(modulePath);
    for(const success of [false,false,true]){
      const common={actor:'agent' as const,tool_name:'Attachments.readText',
        file_path:'/fixture/private-audit-marker',details:{fixture:'private-audit-marker'}};
      await auditService.writeLog({...common,event_type:'tool_execution_start'});
      await auditService.writeLog({...common,event_type:'tool_execution_end',success});
    }
  });
  const table=page.getByRole('table');
  const rows=table.locator('tbody tr').filter({has:page.getByRole('cell',{name:'Attachments.readText',exact:true})});
  await expect(rows).toHaveCount(6);
  const expected=[
    ['tool_execution_end','success'],['tool_execution_start','info'],
    ['tool_execution_end','failed'],['tool_execution_start','info'],
    ['tool_execution_end','failed'],['tool_execution_start','info'],
  ] as const;
  for(const size of [{width:1720,height:980},{width:1280,height:640},{width:900,height:640}]){
    await page.setViewportSize(size);
    // The summary must be accessible via the table's own scroll region even
    // when the surrounding desktop settings view is narrow. Match both the
    // DOM and rendered text for every ordered row, not just the title tooltip.
    for(let i=0;i<expected.length;i++){
      const row=rows.nth(i),status=row.getByRole('cell').nth(2),summary=row.getByRole('cell').nth(3);
      const [event,result]=expected[i];
      await expect(summary).toHaveText(event,{useInnerText:true});
      expect((await summary.textContent())?.trim()).toBe(event);
      expect((await status.innerText()).trim().toLowerCase()).toBe(result);
      expect((await status.textContent())?.trim().toLowerCase()).toBe(result);
      await expect(summary).toBeVisible();
      await summary.evaluate(cell=>cell.scrollIntoView({block:'center',inline:'center'}));
      await expect(summary).toBeInViewport({ratio:0.8});
      expect(await summary.evaluate(cell=>{
        // Verify the label itself has painted-area geometry inside every
        // clipping ancestor; a visible table cell/tooltip alone is not proof.
        const style=getComputedStyle(cell);
        if(style.overflowX==='hidden'||style.overflowX==='clip'||style.textOverflow==='ellipsis')return false;
        const walker=document.createTreeWalker(cell,NodeFilter.SHOW_TEXT);
        const rects:DOMRect[]=[];
        for(let node=walker.nextNode();node;node=walker.nextNode()){
          if(!node.textContent?.trim())continue;
          const range=document.createRange();range.selectNodeContents(node);
          rects.push(...Array.from(range.getClientRects()).filter(r=>r.width>0&&r.height>0));
        }
        if(!rects.length)return false;
        return rects.every(rect=>{
          let left=0,top=0,right=innerWidth,bottom=innerHeight;
          for(let parent:Element|null=cell;parent;parent=parent.parentElement){
            const css=getComputedStyle(parent),box=parent.getBoundingClientRect();
            if(['auto','scroll','hidden','clip'].includes(css.overflowX)){
              left=Math.max(left,box.left+parent.clientLeft);
              right=Math.min(right,box.left+parent.clientLeft+parent.clientWidth);
            }
            if(['auto','scroll','hidden','clip'].includes(css.overflowY)){
              top=Math.max(top,box.top+parent.clientTop);
              bottom=Math.min(bottom,box.top+parent.clientTop+parent.clientHeight);
            }
          }
          return rect.left>=left-2&&rect.right<=right+2&&rect.top>=top-2&&rect.bottom<=bottom+2;
        });
      })).toBe(true);
    }
    expect(await table.innerText()).not.toContain('private-audit-marker');
    expect(await table.textContent()).not.toContain('private-audit-marker');
  }
});


test.describe('reviewed recorded utility text draft handoff',()=>{
  test.use({serviceWorkers:'block'});
  test('actual approved utility result stays local until exact draft confirmation',async({page})=>{
    const owner='recorded-draft-A',other='recorded-draft-B',app=url,origin=new URL(app).origin,provider='http://127.0.0.1:11991';
    const input=JSON.stringify({garden:['blue','green'],count:4}),expected=JSON.stringify(JSON.parse(input),null,2);
    const objective='Use Utility.prettyJson with arguments: '+JSON.stringify({input});
    const final='The JSON formatting is complete.';
    const key='manus-composer-draft-v2:session:'+owner;
    const prior='Keep this explanation. \n',otherDraft='Other session draft.';
    const posts:string[]=[],unexpected:string[]=[];let tags=0;
    await page.setViewportSize({width:1720,height:980});
    await page.addInitScript(({owner,other,provider,otherDraft})=>{
      if(localStorage.getItem('recorded-draft-fixture-initialized'))return;
      const now=Date.now(),save=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
      localStorage.setItem('recorded-draft-fixture-initialized','yes');
      localStorage.setItem('manus-composer-draft-v2:session:'+other,otherDraft);
      save('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
        modelConfig:{provider:'ollama',model:'fixture',baseUrl:provider,maxTokens:4096,temperature:0},providerAccessPoints:{ollama:provider}});
      save('manus-agent-store',{currentSessionId:owner,sessions:[
        {id:owner,title:'Recorded draft A',status:'idle',timestamp:now},
        {id:other,title:'Recorded draft B',status:'idle',timestamp:now-1},
      ]});
    },{owner,other,provider,otherDraft});
    await page.route('**/*',async route=>{
      const request=route.request(),target=new URL(request.url()),method=request.method();
      if(target.origin===origin&&['GET','HEAD'].includes(method)&&!/^\/api(?:\/|$)/.test(target.pathname))return route.continue();
      if(target.origin!==provider||!['/api/tags','/api/chat'].includes(target.pathname)){
        unexpected.push(method+' '+target.origin+target.pathname);return route.abort();
      }
      const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
      if(method==='OPTIONS')return route.fulfill({headers,status:204});
      if(method==='GET'&&target.pathname==='/api/tags'){++tags;return route.fulfill({headers,json:{models:[{name:'fixture'}]}});}
      if(method!=='POST'||target.pathname!=='/api/chat'||posts.length>=2){
        unexpected.push(method+' '+target.pathname);return route.abort();
      }
      posts.push(request.postDataJSON().messages.at(-1).content);
      const content=posts.length===1?'Action: Utility.prettyJson\nAction Input: '+JSON.stringify({input}):'Final Answer: '+final;
      return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
        JSON.stringify({done:false,message:{role:'assistant',content}})+'\n'+JSON.stringify({done:true})+'\n'});
    });
    await page.goto(app);
    const editor=page.getByPlaceholder('Describe your next objective...');
    await editor.fill(objective);await editor.press('Enter');
    const permission=page.getByRole('dialog',{name:'Permission Required'});
    await expect(permission.getByText('Execute tool Utility.prettyJson',{exact:true})).toBeVisible();
    expect(JSON.parse((await permission.getByLabel('Exact utility input').textContent())!)).toEqual({input});
    expect(posts).toHaveLength(1);
    await permission.getByRole('button',{name:/^Allow once/}).click();
    await expect(page.locator('[data-index] .prose').getByText(final,{exact:true}).last()).toBeVisible();
    expect(posts).toEqual([expect.stringContaining(objective),'Observation: '+expected]);
    const snapshot=()=>page.evaluate(()=>{
      const read=(key:string)=>JSON.parse(localStorage.getItem(key)||'{}').state;
      return {transcript:read('manus-transcript-store'),queue:read('manus-task-queue-store'),approvals:read('manus-approval-store')?.requests||[],index:read('manus-workspace-index')};
    });
    await expect.poll(async()=>(await snapshot()).queue.tasks.find((task:{sessionId:string})=>task.sessionId===owner)?.status).toBe('completed');
    const actual=await snapshot(),tagCount=tags;
    const results=actual.transcript.eventsBySession[owner].filter((event:{type:string;label:string})=>event.type==='tool_result'&&event.label==='Result: Utility.prettyJson');
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({sessionId:owner,detail:expected,success:true});

    await editor.fill(prior);
    const saved=()=>page.evaluate(({key,other})=>({draft:localStorage.getItem(key),other:localStorage.getItem('manus-composer-draft-v2:session:'+other)}),{key,other});
    await expect.poll(saved).toEqual({draft:prior,other:otherDraft});
    const timeline=page.getByRole('region',{name:'Run timeline',exact:true});
    await timeline.getByRole('button',{name:'Show recorded result for Utility.prettyJson',exact:true}).click();
    const result=timeline.locator('pre[aria-label="Recorded utility result"]');
    expect(await result.textContent()).toBe(expected);
    const handoff=timeline.getByRole('group',{name:'Recorded text draft handoff'});
    const prepare=handoff.getByRole('button',{name:'Review recorded text for draft',exact:true});
    const confirm=handoff.getByRole('button',{name:'Append reviewed recorded text to draft',exact:true});
    const preview=handoff.getByLabel('Exact recorded text for draft',{exact:true});
    const openReview=async()=>{
      await prepare.click();await expect(preview).toHaveValue(JSON.stringify(expected));
      await expect(preview).toHaveAttribute('readonly','');
    };
    await openReview();
    expect(await saved()).toEqual({draft:prior,other:otherDraft});
    expect(await snapshot()).toEqual(actual);

    // Exact draft edits retire the old review, including edit back to
    // the same bytes. They do not stage or execute another task.
    await editor.fill('Changed draft.');
    await expect(preview).toHaveCount(0);
    await editor.fill(prior);
    await openReview();
    // Change the exact mounted confirmation only during the raw draft
    // storage read, after prior UI checks. The actual trusted button
    // dispatch and the real CAS must refuse it; no fake app callback.
    const field=await preview.elementHandle(),button=await confirm.elementHandle();
    if(!field||!button)throw Error('Missing owned review controls');
    await button.evaluate((control,{field,draftKey})=>{
      control.addEventListener('click',event=>{
        if(!event.isTrusted||!control.isConnected||!(field instanceof HTMLTextAreaElement)||!field.isConnected)return;
        const original=Storage.prototype.getItem;
        Storage.prototype.getItem=function(this:Storage,k:string){
          const value=Reflect.apply(original,this,[k]);
          if(this===localStorage&&k===draftKey){
            Storage.prototype.getItem=original;
            field.value='"tampered review"';
            control.setAttribute('data-fixture-raw-read','observed');
          }
          return value;
        };
      },{capture:true,once:true});
    },{field,draftKey:key});
    await button.click();
    expect(await button.getAttribute('data-fixture-raw-read')).toBe('observed');
    await expect(preview).toHaveCount(0);
    expect(await saved()).toEqual({draft:prior,other:otherDraft});
    expect(await snapshot()).toEqual(actual);expect(posts).toHaveLength(2);expect(tags).toBe(tagCount);

    await openReview();await confirm.click();
    await expect(handoff.getByRole('status')).toHaveText('Added exact recorded text to this session’s editable draft. Nothing was submitted.');
    await expect(preview).toHaveCount(0);
    await expect(editor).toHaveValue(prior+'\n\n'+expected);
    expect(await saved()).toEqual({draft:prior+'\n\n'+expected,other:otherDraft});
    expect(await snapshot()).toEqual(actual);expect(posts).toHaveLength(2);expect(tags).toBe(tagCount);expect(unexpected).toEqual([]);
    await page.reload();
    await expect(editor).toHaveValue(prior+'\n\n'+expected);
    await expect(preview).toHaveCount(0);
    expect(posts).toHaveLength(2);expect(unexpected).toEqual([]);
  });

  test('live draft review retires on replay, owner ABA, record replacement and hide; other results stay read-only',async({page})=>{
    const owner='recorded-review-a',other='recorded-review-b',origin=new URL(url).origin;
    const expected='{\n  "shape": "circle"\n}',draft='Local draft only.',otherDraft='Other local draft.';
    const unexpected:string[]=[];
    await page.setViewportSize({width:1720,height:980});
    await page.addInitScript(({owner,other,expected,draft,otherDraft})=>{
      const now=Date.now(),save=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
      save('ai-agent-settings',{onboarding_complete:true,shownTips:[]});
      save('manus-agent-store',{currentSessionId:owner,sessions:[
        {id:owner,title:'Review A',status:'idle',timestamp:now},{id:other,title:'Review B',status:'idle',timestamp:now-1},
      ]});
      localStorage.setItem('manus-composer-draft-v2:session:'+owner,draft);
      localStorage.setItem('manus-composer-draft-v2:session:'+other,otherDraft);
      const row=(sessionId:string,id:string,label:string,detail:string,success:boolean,extra={})=>({
        id,sessionId,type:'tool_result',label,detail,success,timestamp:now,...extra,
      });
      save('manus-transcript-store',{messagesBySession:{},summariesBySession:{},eventsBySession:{
        [owner]:[
          row(owner,'success-record','Result: Utility.prettyJson',expected,true),
          row(owner,'later-record','Result: Utility.wordCount','6',true),
        ],
        [other]:[
          row(other,'failed-record','Result: Utility.prettyJson','Formatting did not complete.',false),
          row(other,'large-record','Result: Utility.slugify','x'.repeat(2049),true),
          row(other,'hidden-record','Result: Utility.textDiff','Private note-task result withheld from activity log.',true),
          row(other,'private-record','Result: Utility.textHash','Visible history marker.',true,{privateFileTask:true}),
          row(other,'legacy-record','Result: Utility.unsupported','Unsupported record.',true),
        ],
      }});
    },{owner,other,expected,draft,otherDraft});
    await page.route('**/*',route=>{
      const request=route.request(),target=new URL(request.url());
      if(target.origin===origin&&['GET','HEAD'].includes(request.method())&&!/^\/api(?:\/|$)/.test(target.pathname))return route.continue();
      unexpected.push(request.method()+' '+target.origin+target.pathname);return route.abort();
    });
    await page.goto(url);
    const timeline=page.getByRole('region',{name:'Run timeline',exact:true});
    const show=timeline.getByRole('button',{name:'Show recorded result for Utility.prettyJson',exact:true});
    const hide=timeline.getByRole('button',{name:'Hide recorded result for Utility.prettyJson',exact:true});
    const prepare=timeline.getByRole('button',{name:'Review recorded text for draft',exact:true});
    const preview=timeline.getByLabel('Exact recorded text for draft',{exact:true});
    const assertUnchanged=async()=>{
      expect(await page.evaluate(({owner,other})=>{
        const read=(key:string)=>JSON.parse(localStorage.getItem(key)||'{}').state;
        return {draft:localStorage.getItem('manus-composer-draft-v2:session:'+owner),
          other:localStorage.getItem('manus-composer-draft-v2:session:'+other),
          tasks:read('manus-task-queue-store')?.tasks||[],approvals:read('manus-approval-store')?.requests||[]};
      },{owner,other})).toEqual({draft,other:otherDraft,tasks:[],approvals:[]});
      expect(unexpected).toEqual([]);
    };
    await show.click();await prepare.click();await expect(preview).toHaveValue(JSON.stringify(expected));
    const frame=timeline.getByRole('region',{name:'Replay frame',exact:true});
    await timeline.getByRole('button',{name:'Step replay',exact:true}).click();
    await expect(preview).toHaveCount(0);
    await frame.getByRole('button',{name:'Show recorded result for Utility.prettyJson',exact:true}).click();
    const replayText=frame.locator('pre[aria-label="Recorded utility result"]');
    await expect(replayText).toBeVisible();expect(await replayText.textContent()).toBe(expected);
    await expect(prepare).toHaveCount(0);
    await timeline.getByRole('button',{name:'Reset replay',exact:true}).click();
    await show.click();await prepare.click();
    await page.evaluate(async({owner,other})=>{
      const path='/src/store/useAgentStore.ts';
      const {useAgentStore}=await import(path);
      useAgentStore.setState({currentSessionId:other});useAgentStore.setState({currentSessionId:owner});
    },{owner,other});
    await expect(preview).toHaveCount(0);await assertUnchanged();
    // A reentrant same-ID removal/restore must not keep the old review.
    if(await hide.count())await hide.click();
    await show.click();await prepare.click();await expect(preview).toHaveValue(JSON.stringify(expected));
    await page.evaluate(async(owner)=>{
      const path='/src/store/useTranscriptStore.ts';
      const {useTranscriptStore}=await import(path);
      const state=useTranscriptStore.getState(),events=state.eventsBySession[owner];
      useTranscriptStore.setState({eventsBySession:{...state.eventsBySession,[owner]:events.slice(1)}});
      useTranscriptStore.setState({eventsBySession:state.eventsBySession});
    },owner);
    await expect(preview).toHaveCount(0);await assertUnchanged();
    if(await hide.count())await hide.click();
    await show.click();await prepare.click();await expect(preview).toHaveValue(JSON.stringify(expected));
    await page.getByRole('button',{name:'Application settings',exact:true}).click();
    await expect(timeline).toBeHidden();
    await page.getByRole('button',{name:'Back to workspace',exact:true}).click();
    await expect(preview).toHaveCount(0);await assertUnchanged();
    await page.locator('[data-session-id="'+other+'"]').click();
    await show.click();
    await expect(timeline.locator('pre[aria-label="Recorded utility result"]')).toHaveText('Formatting did not complete.');
    await expect(prepare).toHaveCount(0);
    await timeline.getByRole('button',{name:'Show recorded result for Utility.slugify',exact:true}).click();
    await expect(timeline.getByText(/exceeds the draft handoff limit/)).toBeVisible();
    await expect(prepare).toHaveCount(0);
    await expect(timeline.getByRole('button',{name:/Show recorded result for Utility\.(?:textDiff|textHash|unsupported)/})).toHaveCount(0);
    await assertUnchanged();
  });
});
