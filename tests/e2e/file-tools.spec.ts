import { test, expect } from '@playwright/test';
import { allowOnlyPreviewAssets, isolatedPreviewUrl, seedPreviewSettings } from './fixtures/isolated-preview';

test.use({serviceWorkers:'block'});

test('a synthetic composer drop retains only allowed references, never opens a native or provider action', async ({page}) => {
  const unexpected=await allowOnlyPreviewAssets(page);
  await seedPreviewSettings(page);
  await page.goto(isolatedPreviewUrl);
  const editor=page.getByPlaceholder('Describe your next objective...');
  const draft='Review this dropped fixture.';
  await editor.fill(draft);
  // In-memory File objects only. Drop on the actual composer, not document.body.
  // No file input points at an OS path and no raw file bytes are read by a tool.
  const dataTransfer=await page.evaluateHandle(()=>{
    const dt=new DataTransfer();
    dt.items.add(new File(['SYNTHETIC-PRIVATE-FILE-BODY'],'synthetic-drop.txt',{type:'text/plain'}));
    dt.items.add(new File(['SYNTHETIC-REFUSED-BODY'],'synthetic-drop.exe',{type:'application/octet-stream'}));
    return dt;
  });
  await editor.dispatchEvent('drop',{dataTransfer});
  await dataTransfer.dispose();
  await expect(page.getByRole('button',{name:'synthetic-drop.txt',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'synthetic-drop.exe',exact:true})).toHaveCount(0);
  await expect(page.getByText(/1 file was not attached\./)).toBeVisible();
  await expect(editor).toHaveValue(draft);
  const options=page.getByRole('button',{name:'Options',exact:true});
  if(await options.getAttribute('aria-expanded')!=='true')await options.click();
  const preview=page.getByRole('button',{name:'Preview Brief',exact:true});
  await preview.click();
  const brief=page.locator('pre').filter({hasText:'Manus command brief'});
  await expect(brief).toHaveCount(1);
  await expect(brief).toContainText('synthetic-drop.txt');
  await expect(brief).not.toContainText('synthetic-drop.exe');
  await expect(brief).not.toContainText('SYNTHETIC-PRIVATE-FILE-BODY');
  await expect(brief).not.toContainText('SYNTHETIC-REFUSED-BODY');
  await page.getByRole('button',{name:'Continue Editing',exact:true}).click();
  await page.getByRole('button',{name:'synthetic-drop.txt',exact:true}).click();
  await expect(editor).toHaveValue(draft);
  await preview.click();
  await expect(brief).not.toContainText('Attached references:');
  await expect(brief).not.toContainText('synthetic-drop.txt');
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')!).state.tasks)).toEqual([]);
  expect(unexpected).toEqual([]);
});
