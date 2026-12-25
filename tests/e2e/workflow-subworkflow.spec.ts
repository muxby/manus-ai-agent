import {expect,test} from '@playwright/test';
const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';

test('configure one named composite, inspect its expanded plan, save, deny, stop and complete only by fresh approvals',async({page})=>{
  await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(url).origin?route.continue():route.abort());
  const posts:string[]=[];page.on('request',request=>{if(request.method()==='POST')posts.push(request.url());});
  await page.goto(url);await page.getByRole('button',{name:/skip setup/i}).click();
  const key='manus-workflow-draft',libraryKey='manus-workflow-presets-v1';
  const parent=JSON.stringify({version:1,nodes:[
    {id:'input',type:'UserMessage',position:{x:250,y:50},data:{label:'Text input'}},
    {id:'sub',type:'SubWorkflow',position:{x:250,y:150},data:{label:'Child'}},
    {id:'count',type:'ToolCall',position:{x:250,y:250},data:{label:'Count'}},
  ],edges:[{id:'p1',source:'input',target:'sub'},{id:'p2',source:'sub',target:'count'}]});
  const library=(copies:number)=>JSON.stringify({version:1,entries:[{name:'Clean and repeat',diagram:JSON.stringify({version:1,nodes:[
    {id:'root',type:'UserMessage',position:{x:250,y:50},data:{label:'Input'}},
    {id:'trim',type:'TrimNonblankLines',position:{x:250,y:150},data:{label:'Trim'}},
    {id:'unique',type:'DeduplicateLines',position:{x:250,y:250},data:{label:'Unique'}},
    {id:'repeat',type:'Loop',position:{x:250,y:350},data:{label:'Repeat',repeatCount:copies}},
  ],edges:[{id:'s1',source:'root',target:'trim'},{id:'s2',source:'trim',target:'unique'},{id:'s3',source:'unique',target:'repeat'}]})}]});
  await page.evaluate(({key,libraryKey,parent,initial})=>{localStorage.setItem(key,parent);localStorage.setItem(libraryKey,initial);},{key,libraryKey,parent,initial:library(3)});
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  const nodes=page.locator('.react-flow__node'),edges=page.locator('.react-flow__edge');
  const run=page.getByRole('button',{name:'Run Now',exact:true}),input=page.getByLabel('Input text',{exact:true});
  const presets=page.getByRole('button',{name:'Workflow presets',exact:true}),dialog=page.getByRole('dialog',{name:'Workflow presets',exact:true});
  const choice=dialog.getByRole('combobox',{name:'Saved preset',exact:true}),target=dialog.getByRole('combobox',{name:'Sub-Workflow step',exact:true});
  const apply=dialog.getByRole('button',{name:'Apply named snapshot',exact:true});
  const approval=page.getByRole('dialog',{name:'Permission Required',exact:true});
  await expect(nodes).toHaveCount(3);await expect(edges).toHaveCount(2);
  await input.fill('private-old-draft');await expect(run).toBeDisabled();
  await presets.click();await choice.selectOption('Clean and repeat');await target.selectOption('sub');await expect(apply).toBeEnabled();
  // Change the stored named source without firing storage event; explicit click
  // must re-read and reject old source rather than binding the changed snapshot.
  await page.evaluate(({libraryKey,next})=>localStorage.setItem(libraryKey,next),{libraryKey,next:library(2)});
  await apply.click();await expect(dialog.getByRole('alert')).toContainText('Saved presets changed');
  await expect(choice).toHaveValue('');await expect(nodes).toHaveCount(3);
  await page.evaluate(({libraryKey,next})=>localStorage.setItem(libraryKey,next),{libraryKey,next:library(3)});
  await dialog.getByRole('button',{name:'Close presets',exact:true}).click();await presets.click();
  await choice.selectOption('Clean and repeat');await target.selectOption('sub');
  await expect(dialog.getByRole('list',{name:'Named child operations'})).toContainText('3 copies');
  await apply.click();await expect(dialog).toHaveCount(0);
  await expect(nodes).toHaveCount(3);await expect(edges).toHaveCount(2);
  await expect(nodes.getByText('Sub-Workflow: Clean and repeat',{exact:true})).toBeVisible();
  await expect(input).toHaveValue('');await expect(approval).toHaveCount(0);
  expect(await page.evaluate(k=>localStorage.getItem(k),key)).toBe(parent);
  const plan=page.getByRole('list',{name:'Expanded local operation plan'});
  await expect(plan.getByRole('listitem')).toHaveCount(5);
  await expect(plan).toContainText('copy 3 of 3');
  await page.getByRole('button',{name:'Undo',exact:true}).click();await expect(plan).toHaveCount(0);
  await page.getByRole('button',{name:'Redo',exact:true}).click();await expect(plan.getByRole('listitem')).toHaveCount(5);
  await page.getByRole('button',{name:'Save',exact:true}).click();
  const saved=await page.evaluate(k=>localStorage.getItem(k),key);
  expect(JSON.parse(saved!).version).toBe(2);expect(saved).not.toContain('private-old-draft');
  // Changing the original library no longer changes this named composite.
  await page.evaluate(({libraryKey,next})=>localStorage.setItem(libraryKey,next),{libraryKey,next:library(2)});
  const allow=()=>approval.getByRole('button',{name:/^Allow once/}).click();
  const begin=async()=>{await input.fill('one\none\n two ');await run.click();await expect(approval.getByText('Workflow.trimNonblankLines',{exact:true})).toBeVisible();};
  await begin();await allow();await expect(approval.getByText('Workflow.deduplicateLines',{exact:true})).toBeVisible();await allow();
  await expect(approval.getByText(/Copy 2 of 3\./)).toBeVisible();await allow();
  await expect(approval.getByText(/Copy 3 of 3\./)).toBeVisible();await approval.getByRole('button',{name:/^Deny/}).click();
  await expect(page.getByText(/was denied/)).toBeVisible();await expect(page.getByText(/^Word count: [0-9]+$/)).toHaveCount(0);
  await begin();await approval.getByRole('button',{name:/^Stop workflow/}).click();
  await expect(page.getByText('Workflow cancelled. No final result was returned.',{exact:true})).toBeVisible();
  await begin();await allow();await expect(approval.getByText('Workflow.deduplicateLines',{exact:true})).toBeVisible();await allow();
  await expect(approval.getByText(/Copy 2 of 3\./)).toBeVisible();await allow();
  await expect(approval.getByText(/Copy 3 of 3\./)).toBeVisible();await allow();
  await expect(approval.getByText('Utility.wordCount',{exact:true})).toBeVisible();await allow();
  await expect(page.getByText('Word count: 6',{exact:true})).toBeVisible();expect(posts).toEqual([]);
});
