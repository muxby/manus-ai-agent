import { test, expect, type Page } from '@playwright/test';

const app = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
const service = 'http://127.0.0.1:8178';
const cors = { 'Access-Control-Allow-Origin': new URL(app).origin };
async function open(page: Page) {
  await page.goto(app); await page.getByRole('button', { name: /skip setup/i }).click();
  await page.getByPlaceholder('Describe your next objective...').fill('Typed first.');
  await page.getByRole('button', { name: 'Voice dictation' }).click();
}

// This stream is generated in the browser. It does not request or open a physical input device.
async function syntheticMic(page: Page, denied = false) {
  await page.addInitScript(deny => {
    (window as any).__micCalls = 0;
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
      (window as any).__micCalls++;
      if (deny) throw new DOMException('Denied', 'NotAllowedError');
      const ctx = new AudioContext(); const dst = ctx.createMediaStreamDestination();
      const osc = ctx.createOscillator(); osc.connect(dst); osc.start(); await ctx.resume();
      (window as any).__testTrack = dst.stream.getTracks()[0];
      return dst.stream;
    }});
  }, denied);
}

test('opening dictation and checking a missing model do not touch the mic, send audio, or alter the draft', async ({ page }) => {
  await syntheticMic(page);
  const calls: string[] = [];
  await page.route(service + '/**', route => {calls.push(route.request().method() + ' ' + new URL(route.request().url()).pathname); return route.abort();});
  await open(page); expect(calls).toEqual([]);
  await page.getByRole('button', {name:'Check local model'}).click();
  await expect(page.getByRole('alert')).toContainText('Local Whisper unavailable');
  expect(await page.evaluate(()=>(window as any).__micCalls)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('Typed first.');
  expect(calls).toEqual(['GET /health']);
});

test('mic denial leaves the draft unchanged and never sends audio', async ({ page }) => {
  await syntheticMic(page, true);
  let posts = 0;
  await page.route(service + '/**', route => { if(route.request().method()==='POST') posts++;
    return route.fulfill({headers:cors,json:{status:'ok'}}); });
  await open(page); await page.getByRole('button', {name:'Check local model'}).click();
  await page.getByRole('button',{name:'Record microphone'}).click();
  await expect(page.getByRole('alert')).toContainText('permission was denied');
  await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('Typed first.'); expect(posts).toBe(0);
});

test('record/discard never sends; failed local transcription never inserts or submits a task', async ({ page }) => {
  await syntheticMic(page); const requests: string[]=[];
  await page.route(service + '/**', route => { const r=route.request(); requests.push(r.method()+' '+new URL(r.url()).pathname);
    return r.method()==='POST' ? route.fulfill({headers:cors,json:{text:''}}) : route.fulfill({headers:cors,json:{status:'ok'}}); });
  await open(page);
  for(const i of [0,1]) {
    if (i) await page.getByRole('button', {name:'Voice dictation'}).click();
    await page.getByRole('button', {name:'Check local model'}).click(); await page.getByRole('button',{name:'Record microphone'}).click();
    await expect(page.getByRole('button',{name:'Stop recording'})).toBeVisible(); await page.waitForTimeout(850);
    await page.getByRole('button',{name:'Stop recording'}).click(); await expect(page.getByText(/Mic off. Transcribe sends/)).toBeVisible();
    expect(await page.evaluate(()=>(window as any).__testTrack.readyState)).toBe('ended');
    expect(requests.filter(r=>r.startsWith('POST'))).toHaveLength(0);
    if (!i) await page.keyboard.press('Escape');
  }
  await page.getByRole('button',{name:'Transcribe to draft'}).click(); await expect(page.getByRole('alert')).toContainText('No usable speech');
  expect(requests).toEqual(['GET /health','GET /health','POST /inference']);
  await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('Typed first.');
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks?.length || 0)).toBe(0);
});

test('a redirect cannot forward recorded audio to a different service', async ({ page }) => {
  await syntheticMic(page); let redirected = 0;
  await page.route('http://127.0.0.1:8179/**', route => { redirected++; return route.abort(); });
  await page.route(service + '/**', route => route.request().method() === 'POST'
    ? route.fulfill({status:307,headers:{...cors,location:'http://127.0.0.1:8179/other'}})
    : route.fulfill({headers:cors,json:{status:'ok'}}));
  await open(page); await page.getByRole('button',{name:'Check local model'}).click();
  await page.getByRole('button',{name:'Record microphone'}).click();
  await expect(page.getByRole('button',{name:'Stop recording'})).toBeVisible(); await page.waitForTimeout(850);
  await page.getByRole('button',{name:'Stop recording'}).click(); await page.getByRole('button',{name:'Transcribe to draft'}).click();
  await expect(page.getByRole('alert')).toContainText('Your draft is unchanged');
  expect(redirected).toBe(0); await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('Typed first.');
});

test('live local Whisper recognizes generated microphone speech into the draft only', async ({ page, browser }) => {
  test.skip(process.env.MANUS_WHISPER_LIVE !== '1', 'Opt in with a synthetic Chromium audio device and the real local model server.');
  // Fail closed before any microphone call, even if someone sets the env flag on a personal desktop.
  const cdp = await browser.newBrowserCDPSession();
  const flags = (await cdp.send('Browser.getBrowserCommandLine')).arguments; await cdp.detach();
  expect(flags).toContain('--use-fake-device-for-media-stream');
  expect(flags.some(flag => flag.startsWith('--use-file-for-fake-audio-capture=') && flag.length > 34)).toBe(true);
  const unexpected: string[] = [], voice: string[] = [];
  await page.route('**/*', route => {const r=route.request(), url=new URL(r.url());
    if(url.origin===service && ((url.pathname==='/inference' && r.method()==='POST')||(url.pathname==='/health' && r.method()==='GET'))) {
      voice.push(r.method()+' '+url.pathname); return route.continue();
    }
    if(!/^https?:$/.test(url.protocol)||url.origin===new URL(app).origin) return route.continue();
    unexpected.push(url.origin); return route.abort();
  });
  await open(page); await page.getByRole('button', {name:'Check local model'}).click();
  await page.getByRole('button', {name:'Record microphone'}).click();
  await expect(page.getByRole('button', {name:'Stop recording'})).toBeVisible(); await page.waitForTimeout(4700);
  await page.getByRole('button', {name:'Stop recording'}).click(); expect(voice).toEqual(['GET /health']);
  await page.getByRole('button', {name:'Transcribe to draft'}).click();
  const editor=page.getByPlaceholder('Describe your next objective...');
  await expect(editor).toHaveValue(/^Typed first\. .*blue train.*station/i,{timeout:60_000});
  console.log('Synthetic voice result:', await editor.inputValue());
  expect(voice).toEqual(['GET /health','POST /inference']); expect(unexpected).toEqual([]);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks?.length||0)).toBe(0);
});
