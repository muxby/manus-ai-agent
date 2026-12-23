import { expect,test, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
async function start(page:Page, complete=true) {
  await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
  await page.emulateMedia({colorScheme:'dark'});
  await page.addInitScript(complete=>{
    const seed=(key:string,state:object)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify({version:0,state}));};
    seed('ai-agent-settings',{onboarding_complete:complete,shownTips:['tip1','tip2','tip3'],fallbackProviderIds:[]});
    seed('manus-theme',{mode:'light',accentColor:'#7C3AED',fontSize:'medium',reducedMotion:false});
    seed('manus-agent-store',{currentSessionId:'example',sessions:[{id:'example',title:'Local study notes',timestamp:1,status:'idle'}]});
  }, complete);
  await page.goto(url); await openSettings(page);
}
async function openSettings(page:Page) {
  await page.getByRole('button',{name:'Application settings',exact:true}).click();
  await page.getByRole('button',{name:'General',exact:true}).click();
}
const group=(page:Page)=>page.getByRole('group',{name:'App theme'});
test('General reads the saved theme, syncs with header, follows OS only in System and resets only theme mode',async({page})=>{
  await start(page); const g=group(page), root=page.locator('html');
  await expect(g.getByRole('button',{name:'Light'})).toHaveAttribute('aria-pressed','true');
  await expect(root).toHaveAttribute('data-theme','light');
  await page.emulateMedia({colorScheme:'light'}); await page.emulateMedia({colorScheme:'dark'});
  await expect(root).toHaveAttribute('data-theme','light');
  await g.getByRole('button',{name:'System'}).click(); await expect(root).toHaveAttribute('data-theme','dark');
  await page.emulateMedia({colorScheme:'light'}); await expect(root).toHaveAttribute('data-theme','light');
  await page.getByTitle('Dark',{exact:true}).click();
  await expect(g.getByRole('button',{name:'Dark'})).toHaveAttribute('aria-pressed','true');
  await g.getByRole('button',{name:'Light'}).click(); await page.reload(); await openSettings(page);
  await expect(g.getByRole('button',{name:'Light'})).toHaveAttribute('aria-pressed','true');
  const before=await page.evaluate(()=>[localStorage.getItem('ai-agent-settings'),localStorage.getItem('manus-agent-store')]);
  await page.getByRole('button',{name:'Restore dark theme'}).click();
  await expect(root).toHaveAttribute('data-theme','dark'); await expect(page.getByRole('button',{name:'Restore dark theme'})).toBeDisabled();
  expect(await page.evaluate(()=>[localStorage.getItem('ai-agent-settings'),localStorage.getItem('manus-agent-store')])).toEqual(before);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-theme')!).state.mode)).toBe('dark');
});
test('workspace navigation points to the real chooser without opening it or granting access',async({page})=>{
  let choosers=0; page.on('filechooser',()=>{choosers++;});
  await start(page); await expect(page.getByText('No read folder is selected for this session.')).toBeVisible();
  await expect(page.getByRole('combobox')).toHaveCount(0); await expect(page.getByText('/Custom/Path',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Open workspace',exact:true}).click();
  await page.getByRole('button',{name:'Options',exact:true}).click();
  await expect(page.getByRole('button',{name:'Choose workspace folder',exact:true})).toBeVisible();
  expect(choosers).toBe(0);
  // The only file grant below is the explicit chooser, using a disposable test directory.
  const folder=test.info().outputPath('tutorial-notes'); await mkdir(folder,{recursive:true}); await writeFile(join(folder,'note.txt'),'Synthetic local note.');
  const choice=page.waitForEvent('filechooser'); await page.getByRole('button',{name:'Choose workspace folder',exact:true}).click();
  await (await choice).setFiles(folder);
  await expect(page.getByRole('button',{name:'Disconnect folder'})).toBeVisible();
  await openSettings(page); await expect(page.getByText('Selected for this session: tutorial-notes')).toBeVisible();
  await page.reload(); await openSettings(page);
  await expect(page.getByText('No read folder is selected for this session.')).toBeVisible();
});
test('unfinished onboarding offers a route back to setup, not a workspace grant',async({page})=>{
  await start(page,false); await page.getByRole('button',{name:'Return to setup'}).click();
  await expect(page.getByRole('button',{name:/skip setup/i})).toBeVisible();
});
