import type {Page} from '@playwright/test';

export async function openWorkspaceFolderChooser(page:Page) {
  const pending=page.waitForEvent('filechooser');
  await page.getByRole('button',{name:/^(Choose|Change) workspace folder$/}).click();
  return await pending;
}
export async function pickWorkspaceFolder(page:Page,folder:string){
  await (await openWorkspaceFolderChooser(page)).setFiles(folder);
}
