import { expect, test, type Page } from '@playwright/test';

// Renderer-only fixture: a synthetic local PNG and closed native IPC replies.
// This is not an OS picker, WGC, UI Automation, or input acceptance.
const token='0102030405064708890a0b0c0d0e0f10';
const base=process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
async function open(page:Page) {
  const origin=new URL(base).origin;
  await page.route('**/*', r=>new URL(r.request().url()).origin===origin ? r.continue() : r.abort());
  await page.goto(base);
  await page.getByRole('button',{name:/skip setup/i}).click();
  await page.evaluate(token=>{
    Object.defineProperty(navigator,'userAgent',{configurable:true,value:'Windows synthetic control-review fixture'});
    const calls:{command:string,args:Record<string,unknown>}[]=[];
    const pending:{capture?: (v:unknown)=>void, review?: (v:unknown)=>void}={};
    const png=()=>Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAGQAAAAyCAYAAACqNX6+AAAAKklEQVR4nO3BAQ0AAADCoPdPbQ43oAAAAAAAAAAAAAAAAAAAAAAAAAD4NE5SAAEah7rXAAAAAElFTkSuQmCC'),c=>c.charCodeAt(0));
    const envelope=()=>{
      const pixels=png(), bytes=new Uint8Array(32+pixels.length);
      bytes.set([77,78,83,67,85,73,65,49]);
      for(let i=0;i<16;i++) bytes[8+i]=Number.parseInt(token.slice(2*i,2*i+2),16);
      new DataView(bytes.buffer).setUint32(24,pixels.length,true);
      bytes.set(pixels,32);return bytes.buffer;
    };
    Object.assign(window,{
      __TAURI_INTERNALS__:{invoke:(command:string,args:Record<string,unknown>={})=>{
        calls.push({command,args});
        if(command==='native_window_preview_state'&&Object.keys(args).length===0) return Promise.resolve('ready');
        if(command==='capture_native_window_preview'&&args.controlReview===true&&Object.keys(args).length===1)
          return new Promise(resolve=>{pending.capture=resolve;});
        if(command==='review_native_window_control'&&args.token===token&&Object.keys(args).length===1)
          return new Promise(resolve=>{pending.review=resolve;});
        if(command==='retire_native_window_control'&&args.token===token&&Object.keys(args).length===1)
          return Promise.resolve();
        return Promise.reject(new Error('Unexpected control fixture IPC'));
      }},
      nativeControlProbe:{calls:()=>calls.map(c=>({...c})),
        capture:()=>{const done=pending.capture;delete pending.capture;done?.(envelope());},
        review:(value:string)=>{const done=pending.review;delete pending.review;done?.(value);}},
    });
  },token);
  await page.getByRole('button',{name:'Window preview'}).click();
  return page.getByRole('dialog',{name:'Window preview'});
}
const calls=(page:Page)=>page.evaluate(()=>(window as any).nativeControlProbe.calls() as {command:string,args:Record<string,unknown>}[]);
const count=async(page:Page,command:string)=>(await calls(page)).filter(c=>c.command===command).length;

async function takeReviewStill(page:Page, dialog:ReturnType<Page['getByRole']>) {
  const choose=dialog.getByRole('button',{name:'Choose a window for one control review'});
  await expect(choose).toBeEnabled();
  await choose.click();
  await expect.poll(()=>count(page,'capture_native_window_preview')).toBe(1);
  await page.evaluate(()=>(window as any).nativeControlProbe.capture());
  await expect(dialog.getByRole('img',{name:'Local snapshot of the chosen window'})).toBeVisible();
  await expect(dialog.getByRole('button',{name:'Review one control in this window'})).toBeEnabled();
}

test('control review is an explicit native token-only request; no guide or pixel action',async({page})=>{
  const dialog=await open(page);
  await takeReviewStill(page,dialog);
  await expect(dialog.getByRole('button',{name:'Open Freefall guide'})).toHaveCount(0);
  await expect(dialog.getByRole('button',{name:'Read English text locally'})).toHaveCount(0);
  await dialog.getByRole('img',{name:'Local snapshot of the chosen window'}).click({position:{x:12,y:10}});
  const action=dialog.getByRole('button',{name:'Review one control in this window'});
  await action.evaluate(button=>(button as HTMLButtonElement).click());
  expect(await count(page,'review_native_window_control')).toBe(0);
  await action.click();
  await expect.poll(()=>count(page,'review_native_window_control')).toBe(1);
  await expect(dialog.getByRole('button',{name:'Cancel control review'})).toBeVisible();
  await expect(dialog.getByRole('button',{name:'Choose a window for one control review'})).toBeDisabled();
  await page.evaluate(()=>(window as any).nativeControlProbe.review('request-returned'));
  await expect(dialog.getByText(/One approved control request returned. The app change is not verified/)).toBeVisible();
  await expect(dialog.getByRole('img')).toHaveCount(0);
  await expect.poll(()=>count(page,'retire_native_window_control')).toBe(1);
  const observed=(await calls(page)).filter(c=>c.command==='review_native_window_control');
  expect(observed).toEqual([{command:'review_native_window_control',args:{token}}]);
});

test('close during a native control review revokes the exact token and drops late reply',async({page})=>{
  const dialog=await open(page);
  await takeReviewStill(page,dialog);
  await dialog.getByRole('button',{name:'Review one control in this window'}).click();
  await expect.poll(()=>count(page,'review_native_window_control')).toBe(1);
  await dialog.getByRole('button',{name:'Close preview'}).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(()=>count(page,'retire_native_window_control')).toBe(1);
  await page.evaluate(()=>(window as any).nativeControlProbe.review('request-returned'));
  await page.getByRole('button',{name:'Window preview'}).click();
  await expect(dialog.getByRole('img')).toHaveCount(0);
  await expect(dialog.getByRole('button',{name:'Review one control in this window'})).toHaveCount(0);
  await expect(dialog.getByText(/One approved control request returned/)).toHaveCount(0);
  expect(await count(page,'review_native_window_control')).toBe(1);
});

test('close while opt-in capture is pending revokes late snapshot without a native action',async({page})=>{
  const dialog=await open(page);
  const choose=dialog.getByRole('button',{name:'Choose a window for one control review'});
  await expect(choose).toBeEnabled();await choose.click();
  await expect.poll(()=>count(page,'capture_native_window_preview')).toBe(1);
  await dialog.getByRole('button',{name:'Close preview'}).click();
  await page.evaluate(()=>(window as any).nativeControlProbe.capture());
  await expect.poll(()=>count(page,'retire_native_window_control')).toBe(1);
  await page.getByRole('button',{name:'Window preview'}).click();
  await expect(dialog.getByRole('img')).toHaveCount(0);
  await expect(dialog.getByRole('button',{name:'Review one control in this window'})).toHaveCount(0);
  expect(await count(page,'review_native_window_control')).toBe(0);
});
