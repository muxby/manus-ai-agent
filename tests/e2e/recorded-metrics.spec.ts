import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, populated: boolean) {
  const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  await page.route('**/*', r => new URL(r.request().url()).origin === new URL(url).origin ? r.continue() : r.abort());
  await page.addInitScript(populated => {
    const save = (key: string, state: object) => localStorage.setItem(key, JSON.stringify({ state, version: 0 }));
    const t = Date.now() - 360000;
    save('ai-agent-settings',{onboarding_complete:true,shownTips:[]});
    save('manus-agent-store', { currentSessionId:null, sessions:populated ? [{ id:'s',title:'Recorded history note',timestamp:t,status:'completed'}] : [] });
    const cost = (sessionId:string, model:string,id:string) => ({id,sessionId,model,provider:'ollama',promptTokens:3,completionTokens:5,createdAt:t,estimatedCostUsd:0});
    save('manus-cost-store',{records:populated ? [cost('s','qwen2.5:1.5b','a'),cost('s','qwen2.5:1.5b','b'),cost('removed','orphan-model','c')] : []});
    const e = (id:string,sessionId:string) => ({ id,sessionId,type:'tool_call',label:'Tool: Word count',detail:'',timestamp:t });
    save('manus-transcript-store',{ messagesBySession:{}, summariesBySession:{}, eventsBySession:populated ? {s:[e('a','s'),e('b','s')],removed:[e('x','removed')]} : {}});
    const task=(id:string,duration:number,sessionId='s')=>({id,sessionId,title:'Timed sample',payload:'',createdAt:t,updatedAt:t+duration,startedAt:t,completedAt:t+duration,status:'completed',attempts:1});
    save('manus-task-queue-store',{runnerEnabled:false,tasks:populated ? [task('a',3000),task('b',9000),task('c',30000),task('orphan',240000,'removed'),task('invalid',-3000)] : []});
  }, populated);
  await page.goto(url);
}

for (const populated of [false,true]) {
  test('History, Activity and Health reflect ' + (populated ? 'stored local records' : 'empty local records'), async ({page}) => {
    await open(page,populated);
    await page.getByRole('button',{name:'History',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Session History'})).toBeVisible();
    if (populated) {
      await expect(page.getByText('qwen2.5:1.5b · 2',{exact:true})).toBeVisible();
      await expect(page.getByText('Word count · 2',{exact:true})).toBeVisible();
      await expect(page.getByText('orphan-model',{exact:false})).toHaveCount(0);
      await page.getByRole('row').filter({hasText:'Recorded history note'}).getByRole('button',{name:'Open'}).click();
      await expect(page.getByRole('heading',{name:'Recorded history note'})).toBeVisible();
    } else {
      await expect(page.getByText('No model usage recorded.')).toBeVisible();
      await expect(page.getByText('No tool calls recorded.')).toBeVisible();
      await expect(page.getByText('Claude 3.5 Sonnet',{exact:true})).toHaveCount(0);
      await page.getByTitle('Back to workspace').click();
    }
    await page.getByRole('button',{name:'Activity',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Activity Dashboard'})).toBeVisible();
    await expect(page.getByText(populated ? '14 s' : 'Not recorded',{exact:true})).toBeVisible();
    if (!populated) await expect(page.getByText('No tool calls recorded.')).toBeVisible();
    await page.getByRole('button',{name:'Close activity dashboard'}).click();
    await page.getByRole('button',{name:'Application settings',exact:true}).click();
    await page.getByRole('button',{name:'Health',exact:true}).click();
    await expect(page.getByRole('heading',{name:'System Health Metrics'})).toBeVisible();
    await expect(page.getByText(populated ? '9 s' : 'Not recorded',{exact:true})).toBeVisible();
    await expect(page.getByText('Not measured',{exact:true})).toBeVisible();
    await expect(page.getByText('Unavailable',{exact:true})).toBeVisible();
    await expect(page.getByText(/245ms|940ms|124MB|4m 32s/)).toHaveCount(0);
  });
}
