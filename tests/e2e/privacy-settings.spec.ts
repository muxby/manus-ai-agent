import {pickWorkspaceFolder} from './workspace-folder-picker';
import { expect,test } from '@playwright/test';
import { mkdir,writeFile } from 'node:fs/promises';
import { join } from 'node:path';

test('Privacy & Security disconnects the actual current read folder and forgets only reviewed decisions',async({page},info)=>{
  const url=process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin=new URL(url).origin,unexpected:string[]=[];
  await page.route('**/*',route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin===origin && ['GET','HEAD'].includes(req.method())) return route.continue();
    unexpected.push(req.method()+' '+u.origin);return route.abort();
  });
  await page.goto(url); await page.getByRole('button',{name:/skip setup/i}).click();
  const folder=info.outputPath('privacy-fixture');
  await mkdir(folder,{recursive:true});await writeFile(join(folder,'note.txt'),'Synthetic private note; do not read.');
  // Use the actual chooser, never grant access to any user's real folder.
  await pickWorkspaceFolder(page,folder);
  await expect(page.getByRole('button',{name:'Disconnect folder'})).toBeVisible();
  await page.evaluate(async()=>{
    const url='/src/agent-core/security/permissions.ts';
    const {permissionManager}=await import(url);
    permissionManager.addPermission({id:'privacy-one',tool_category:'workspace:fixture',scope:'always',granted:true,granted_at:1});
    permissionManager.addPermission({id:'privacy-two',tool_category:'system:access',scope:'always',granted:false,granted_at:1});
    permissionManager.addPermission({id:'privacy-workflow',tool_category:'workflow:word-count',scope:'always',granted:true,granted_at:1});
  });
  const open=async()=>{
    await page.getByRole('button',{name:'Application settings'}).click();
    await page.getByRole('button',{name:'Privacy & Security',exact:true}).click();
  };
  await open();
  await expect(page.getByRole('heading',{name:'Privacy & Security'})).toBeVisible();
  await expect(page.getByText('Read folder selected · 1 eligible text file(s)')).toBeVisible();
  await expect(page.getByText('2 remembered decision(s)')).toBeVisible();
  await page.getByRole('button',{name:'Forget remembered decisions'}).click();
  await page.getByRole('button',{name:'Keep decisions'}).click();
  await expect(page.getByText('2 remembered decision(s)')).toBeVisible();
  await page.getByRole('button',{name:'Forget remembered decisions'}).click();
  // A permission appearing after the confirmation opened is not part of it.
  await page.evaluate(async()=>{
    const url='/src/agent-core/security/permissions.ts';
    const {permissionManager}=await import(url);
    permissionManager.addPermission({id:'privacy-later',tool_category:'workspace:new-fixture',scope:'session',granted:true,granted_at:2});
  });
  await expect(page.getByText('3 remembered decision(s)')).toBeVisible();
  await page.getByRole('button',{name:'Confirm forget'}).click();
  await expect(page.getByRole('status').filter({hasText:'Forgot 2 remembered tool decision(s)'})).toBeVisible();
  await expect(page.getByText('1 remembered decision(s)')).toBeVisible();
  expect(await page.evaluate(async()=>{
    const url='/src/agent-core/security/permissions.ts';
    const {permissionManager}=await import(url);
    return permissionManager.getPermissions().map((p:{id:string})=>p.id).filter((id:string)=>id.startsWith('privacy-')).sort();
  })).toEqual(['privacy-later','privacy-workflow']);
  await page.getByRole('button',{name:'Manage tool approvals'}).click();
  await expect(page.getByRole('heading',{name:'Tool approvals'})).toBeVisible();
  await page.getByRole('button',{name:'Privacy & Security',exact:true}).click();
  await page.getByRole('button',{name:'Disconnect read folder'}).click();
  await expect(page.getByRole('button',{name:'Disconnect read folder'})).toBeDisabled();
  await expect(page.getByText('No read folder selected for this session.',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Back to workspace'}).click();
  await expect(page.getByRole('button',{name:'Disconnect folder'})).toHaveCount(0);
  await open();
  await page.getByRole('button',{name:'Manage memory notes'}).click();
  await expect(page.getByRole('group',{name:'Manage manual memory notes'})).toBeVisible();
  await page.getByRole('button',{name:'Privacy & Security',exact:true}).click();
  const search=page.getByPlaceholder('Search settings...');
  await search.fill('zzzzqqqqxxxxxxxx');
  await expect(page.getByRole('heading',{name:'Privacy & Security'})).toHaveCount(0);
  await search.fill('Credential storage');
  await expect(page.getByRole('heading',{name:'Privacy & Security'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Manage API keys'})).toBeVisible();
  expect(unexpected).toEqual([]);
});
