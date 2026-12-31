import { expect, test } from '@playwright/test';

test('idle coordination and model settings describe the primary and text-only review scope without running workers', async ({page}) => {
  const app = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin = new URL(app).origin;
  const unexpected: string[] = [];
  await page.addInitScript(() => {
    localStorage.setItem('ai-agent-settings', JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:['tip1','tip2','tip3'],fallbackProviderIds:[],
      modelConfig:{provider:'anthropic',model:'claude-3-5-sonnet-20241022',baseUrl:'https://idle-fixture.invalid',maxTokens:256,temperature:0},
      providerAccessPoints:{anthropic:'https://idle-fixture.invalid'},
    }}));
    localStorage.setItem('manus-agent-store',JSON.stringify({version:0,state:{
      sessions:[{id:'coordination-copy-fixture',title:'Idle coordination copy fixture',status:'idle',timestamp:Date.now()}],
      currentSessionId:'coordination-copy-fixture',
    }}));
  });
  // The unsubmitted idle graph and viewing model preferences are local-only.
  // Refuse any model/network call rather than script or synthesize a response.
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if (url.origin===origin&&['GET','HEAD'].includes(req.method())&&!/^\/api(?:\/|$)/.test(url.pathname)) return route.continue();
    unexpected.push(req.method()+' '+url.origin+url.pathname);
    return route.abort();
  });
  await page.setViewportSize({width:1720,height:980});
  await page.goto(app);
  const graph=page.getByRole('region',{name:'Agent coordination'});
  const root=graph.locator('[data-coordination-agent="@orchestrator"]');
  const checkIdle=async()=>{
    await expect(graph.locator('[data-coordination-agent]')).toHaveCount(1);
    await expect(root.locator('[data-coordination-label]')).toHaveText('Primary');
    await expect(root.locator('[data-coordination-label]')).toBeVisible();
    await expect(root.getByText('No run observed',{exact:true})).toBeVisible();
    await expect(root.getByText('idle',{exact:true})).toBeVisible();
    await expect(graph.locator('[data-coordination-activity]')).toHaveCount(0);
  };
  await expect(graph.locator('svg[data-coordination-layout="graph"]')).toHaveCount(1);
  await checkIdle();
  await page.setViewportSize({width:1280,height:520});
  await expect(graph.getByRole('group',{name:'Compact coordination roster'})).toBeVisible();
  await checkIdle();
  await page.setViewportSize({width:1720,height:980});
  const composer=page.getByPlaceholder('Describe your next objective...');
  await expect(composer).toBeEditable();
  await page.getByRole('group',{name:'Composer model preference'}).getByRole('button',{name:'Configure AI models',exact:true}).click();
  await expect(page.getByText('The main model preference for tasks and optional sequential text-only draft reviews or utility input suggestions. Reviewers do not run tools or choose their own providers.',{exact:true})).toBeVisible();
  await expect(page.getByRole('combobox',{name:'Primary reasoning model'})).toHaveValue('claude-3-5-sonnet-20241022');
  await page.getByRole('button',{name:'Back to workspace',exact:true}).click();
  await checkIdle();
  await expect(page.getByRole('dialog',{name:'Permission Required'})).toHaveCount(0);
  expect(unexpected).toEqual([]);
});
