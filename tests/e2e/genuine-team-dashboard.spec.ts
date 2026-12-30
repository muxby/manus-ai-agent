import {test,expect} from '@playwright/test';

test('ordinary workspace shows an honest empty worker roster and offers no invented controls',async({page})=>{
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(app).origin;
  const posts:string[]=[];
  await page.setViewportSize({width:1440,height:900});
  await page.route('**/*',r=>{
    const req=r.request();
    if(new URL(req.url()).origin===origin&&['GET','HEAD'].includes(req.method()))return r.continue();
    if(req.method()==='POST')posts.push(new URL(req.url()).origin);
    return r.abort();
  });
  await page.addInitScript(()=>{
    const write=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
    write('ai-agent-settings',{onboarding_complete:true,shownTips:['tip1','tip2','tip3']});
    write('manus-agent-store',{sessions:[{id:'empty-work',title:'Local task',status:'idle',timestamp:0}],currentSessionId:'empty-work'});
  });
  await page.goto(app);
  const graph=page.getByRole('region',{name:'Agent coordination'});
  const roster=graph.getByRole('region',{name:'Assigned workers'});
  await expect(roster.getByText('No active assignments')).toBeVisible();
  await expect(roster.getByRole('button')).toHaveCount(0);
  await expect(roster.getByRole('listitem')).toHaveCount(0);
  expect(posts).toEqual([]);
});
