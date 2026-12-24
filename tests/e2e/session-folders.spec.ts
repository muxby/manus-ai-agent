import { test, expect } from '@playwright/test';

test('first folder, exact membership and removal survive reload without deleting chats or bypassing filters',async({page})=>{
  await page.addInitScript(()=>{
    if(sessionStorage.getItem('folder-fixture-initialized'))return;
    sessionStorage.setItem('folder-fixture-initialized','yes');
    localStorage.clear();
    localStorage.setItem('ai-agent-settings',JSON.stringify({state:{onboarding_complete:true,shownTips:[],
      modelConfig:{provider:'ollama',model:'qwen2.5:1.5b',maxTokens:256,temperature:0},fallbackProviderIds:[]},version:0}));
    localStorage.setItem('manus-agent-store',JSON.stringify({state:{sessions:[
      {id:'folder_fixture_a',title:'Alpha study',status:'completed',tags:['Study'],timestamp:Date.now()},
      {id:'folder_fixture_b',title:'Beta work',status:'completed',tags:['Work'],timestamp:Date.now()-1000},
    ],currentSessionId:null},version:0}));
  });
  const url=process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(url).origin?route.continue():route.abort());
  await page.goto(url);
  const folders=page.getByRole('region',{name:'Session folders'});
  await expect(folders.getByRole('button',{name:'Add session folder'})).toBeVisible();
  await expect(page.getByText('2 of 2 sessions',{exact:true})).toBeVisible();
  await folders.getByRole('button',{name:'Add session folder'}).click();
  await folders.getByRole('textbox',{name:'New folder name'}).fill('Study group');
  await folders.getByRole('button',{name:'Green'}).click();
  await folders.getByRole('button',{name:'Create folder'}).click();
  await expect(folders.getByRole('button',{name:'Filter folder Study group'})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByText('0 of 2 sessions',{exact:true})).toBeVisible();
  await folders.getByRole('button',{name:/All sessions/}).click();
  const alpha=page.locator('[data-session-id="folder_fixture_a"]');
  await alpha.getByRole('button',{name:'Session options'}).click({force:true});
  await page.getByRole('button',{name:'Move to folder',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Move session to folder'});
  await dialog.getByRole('combobox',{name:'Destination folder'}).selectOption({label:'Study group'});
  await dialog.getByRole('button',{name:'Move session',exact:true}).click();
  await expect(dialog).toBeHidden();
  await folders.getByRole('button',{name:'Filter folder Study group'}).click();
  await expect(page.getByText('1 of 2 sessions',{exact:true})).toBeVisible();
  await expect(alpha).toBeVisible();
  await expect(page.locator('[data-session-id="folder_fixture_b"]')).toHaveCount(0);
  await page.getByRole('button',{name:'Filter by tag Work'}).click();
  await expect(page.getByText('0 of 2 sessions',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Clear filters'}).click();
  await expect(page.getByText('2 of 2 sessions',{exact:true})).toBeVisible();
  await folders.getByRole('button',{name:'Rename folder Study group'}).click();
  const rename=page.getByRole('dialog',{name:'Rename folder'});
  await rename.getByRole('textbox',{name:'Folder name'}).fill('Study sessions');
  await rename.getByRole('button',{name:'Rename'}).click();
  await page.reload();
  await expect(folders.getByRole('button',{name:'Filter folder Study sessions'})).toBeVisible();
  await folders.getByRole('button',{name:'Filter folder Study sessions'}).click();
  await expect(page.getByText('1 of 2 sessions',{exact:true})).toBeVisible();
  await folders.getByRole('button',{name:'Remove folder Study sessions'}).click();
  const remove=page.getByRole('alertdialog',{name:'Remove folder "Study sessions"?'});
  await expect(remove.getByText(/sessions and their chats, tasks, files and notes stay saved/)).toBeVisible();
  await remove.getByRole('button',{name:'Cancel'}).click();
  await expect(folders.getByRole('button',{name:'Filter folder Study sessions'})).toBeVisible();
  await folders.getByRole('button',{name:'Remove folder Study sessions'}).click();
  await remove.getByRole('button',{name:'Remove folder',exact:true}).click();
  await expect(page.getByText('2 of 2 sessions',{exact:true})).toBeVisible();
  await folders.getByRole('button',{name:/Unfiled/}).click();
  await expect(page.getByText('2 of 2 sessions',{exact:true})).toBeVisible();
  await page.reload();
  await expect(folders.getByRole('button',{name:'Filter folder Study sessions'})).toHaveCount(0);
  await expect(page.getByText('2 of 2 sessions',{exact:true})).toBeVisible();
});
