import { expect, test, type Page } from '@playwright/test';

const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';

async function confirmDelete(page: Page, title: string) {
  const row = page.locator('div.group').filter({has:page.getByText(title,{exact:true})})
    .filter({has:page.getByTitle('Session options')}).last();
  await row.hover();
  await row.getByTitle('Session options').click();
  await page.getByRole('button',{name:'Rename',exact:true}).locator('..')
    .getByRole('button',{name:'Delete',exact:true}).click();
  const dialog = page.getByRole('alertdialog',{name:`Delete "${title}"?`,exact:true});
  await expect(dialog).toBeVisible();
  return dialog;
}

async function localState(page: Page) {
  return page.evaluate(() => {
    const state = (key: string) => JSON.parse(localStorage.getItem(key) || '{}').state;
    const {sessions,currentSessionId} = state('manus-agent-store');
    const transcript = state('manus-transcript-store');
    return {
      sessions:sessions.map(({id}:{id:string}) => id),
      currentSessionId,
      messageSessions:Object.keys(transcript.messagesBySession),
      eventSessions:Object.keys(transcript.eventsBySession),
      summarySessions:Object.keys(transcript.summariesBySession),
      docs:state('manus-workspace-index').documents.map(({id}:{id:string})=>id).sort(),
      tasks:state('manus-task-queue-store').tasks.map(({id}:{id:string})=>id),
    };
  });
}

test('confirmed deletion removes only that session’s app-local chat, index and settled queue records', async ({page}) => {
  const origin = new URL(url).origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.addInitScript(() => {
    if (localStorage.getItem('fixture-seeded')) return;
    localStorage.setItem('fixture-seeded','1');
    const now=Date.now();
    const save=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
    const session=(id:string,title:string)=>({id,title,status:'completed',timestamp:now});
    const note=(id:string,content:string)=>({id,content,role:'user',timestamp:now});
    const event=(sessionId:string,detail:string)=>({id:`evt:${sessionId}`,sessionId,detail,label:'Test read',type:'tool_result',timestamp:now});
    const doc=(sessionId:string,content:string)=>({id:`session:${sessionId}`,source:'session',title:sessionId,sessionId,content,updatedAt:now});
    const task=(sessionId:string,status:string)=>({id:`task:${sessionId}`,sessionId,status,title:sessionId,payload:`prompt:${sessionId}`,
      createdAt:now,updatedAt:now,attempts:0});
    save('ai-agent-settings',{onboarding_complete:true,shownTips:[]});
    save('manus-agent-store',{sessions:[session('chosen','Delete only this chat'),session('other','Keep this other chat')],currentSessionId:'other'});
    save('manus-transcript-store',{
      messagesBySession:{chosen:[note('chosen','selected-secret-fixture')],other:[note('other','keep-other-fixture')],
        orphan:[note('orphan','orphan-private-fixture')]},
      eventsBySession:{chosen:[event('chosen','selected-raw-event')],other:[event('other','other-event')]},
      summariesBySession:{chosen:'selected-summary-fixture',other:'existing-summary-fixture'},
    });
    save('manus-workspace-index',{documents:[
      doc('chosen','selected-index-fixture'),doc('other','other-index-fixture'),doc('orphan','orphan-private-fixture'),
      {id:'manual:keep',source:'file',title:'Manual note',content:'other manual file',updatedAt:now},
    ]});
    save('manus-task-queue-store',{runnerEnabled:false,tasks:[task('chosen','completed'),task('other','queued')]});
  });
  await page.goto(url);

  const busy = await confirmDelete(page,'Keep this other chat');
  await expect(busy.getByText('Stop or cancel this session’s unfinished tasks before deleting it.')).toBeVisible();
  await expect(busy.getByRole('button',{name:'Delete',exact:true})).toBeDisabled();
  await busy.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(busy).toBeHidden();
  expect((await localState(page)).tasks).toEqual(['task:chosen','task:other']);

  const cancel = await confirmDelete(page,'Delete only this chat');
  await expect(cancel.getByText('Remove this session, its unsent saved draft, chat, task records, and transcript search entry from this app. This does not delete exported files, model provider copies, or separate audit records. This cannot be undone.', {exact:true})).toBeVisible();
  await cancel.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(cancel).toBeHidden();
  expect((await localState(page)).messageSessions).toContain('chosen');

  const remove = await confirmDelete(page,'Delete only this chat');
  await remove.getByRole('button',{name:'Delete',exact:true}).click();
  await expect(remove).toBeHidden();
  await expect.poll(() => localState(page)).toEqual({
    sessions:['other'], currentSessionId:'other', messageSessions:['other','orphan'],
    eventSessions:['other'], summarySessions:['other'], docs:['manual:keep','session:orphan','session:other'],tasks:['task:other'],
  });

  await page.reload();
  expect((await localState(page)).sessions).toEqual(['other']);
  await page.getByTitle('Operations Center',{exact:true}).click();
  const search = page.getByPlaceholder('Search all transcripts and indexed workspace memory...');
  for (const query of ['selected-secret-fixture','selected-raw-event','selected-summary-fixture','orphan-private-fixture']) {
    await search.fill(query);
    await expect(page.getByText('No matching messages, events, or summaries.')).toBeVisible();
    await expect(page.getByText('No matching indexed files, sessions, or memory notes.')).toBeVisible();
  }
  await search.fill('keep-other-fixture');
  await expect(page.getByRole('button',{name:/keep-other-fixture/}).first()).toBeVisible();
});
