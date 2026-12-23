import { expect, test } from '@playwright/test';

type Fixture = { surface: string | null; reject?: boolean; delay?: boolean; unavailable?: boolean; audio?: boolean };
// The picker itself is substituted, never the app. Only a locally drawn test
// card enters Chromium's real media-stream -> video -> canvas pipeline.
async function open(page: import('@playwright/test').Page, fixture: Fixture) {
  await page.addInitScript((fixture: Fixture) => {
    const state = { calls: 0, stopped: 0, resolve: () => {}, args: {} as DisplayMediaStreamOptions };
    (window as any).__windowTest = state;
    const picker = async (options: DisplayMediaStreamOptions) => {
      state.calls++; state.args = options;
      if (fixture.reject) throw new DOMException('ignored', 'NotAllowedError');
      const card = document.createElement('canvas'); card.width = 320; card.height = 180;
      const ctx = card.getContext('2d')!;
      const stream = card.captureStream(20);
      const track = stream.getVideoTracks()[0], settings = track.getSettings.bind(track);
      track.getSettings = () => ({ ...settings(), displaySurface: fixture.surface ?? undefined });
      let tick = 0;
      const interval = setInterval(() => {
        ctx.fillStyle = '#18c254'; ctx.fillRect(0, 0, 320, 180);
        ctx.fillStyle = '#161820'; ctx.fillRect(tick++ % 10, 0, 2, 2);
      }, 30);
      const stop = track.stop.bind(track);
      track.stop = () => { clearInterval(interval); state.stopped++; stop(); };
      if (fixture.audio) {
        const ctx = new AudioContext(); const a = ctx.createMediaStreamDestination().stream.getAudioTracks()[0];
        const stopAudio = a.stop.bind(a); a.stop = () => { stopAudio(); state.stopped++; void ctx.close(); }; stream.addTrack(a);
      }
      if (fixture.delay) await new Promise<void>(r => { state.resolve = r; });
      return stream;
    };
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { configurable: true, value: fixture.unavailable ? undefined : picker });
  }, fixture);
  const base = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin = new URL(base).origin;
  await page.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
  await page.goto(base);
  await page.getByRole('button', { name: /skip setup/i }).click();
  await page.getByRole('button', { name: 'Window preview' }).click();
  expect(await page.evaluate(() => (window as any).__windowTest.calls)).toBe(0);
  return page.getByRole('dialog', { name: 'Window preview' });
}
test('opt-in local frame has actual pixels; sharing ends, coordinate stays local and close clears', async ({ page }) => {
  const d = await open(page, { surface: 'window' });
  const posts: string[] = [];
  page.on('request', r => { if (r.method() !== 'GET' && r.method() !== 'HEAD') posts.push(new URL(r.url()).pathname); });
  await d.getByRole('button', { name: 'Choose a window' }).click();
  const frame = d.getByRole('img', { name: 'Local snapshot of the chosen window' });
  await expect(frame).toBeVisible();
  const pixel = await frame.evaluate(el => Array.from((el as HTMLCanvasElement).getContext('2d')!.getImageData(100, 90, 1, 1).data));
  expect(pixel[1]).toBeGreaterThan(150); expect(pixel[0]).toBeLessThan(60); expect(pixel[3]).toBe(255);
  expect(await page.evaluate(() => { const x = (window as any).__windowTest; return [x.calls, x.stopped, x.args.audio]; })).toEqual([1, 1, false]);
  await frame.click({ position: { x: 40, y: 45 } });
  await expect(d.getByText(/Frame position: 40, 45 · not a desktop click/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(d).toHaveCount(0);
  await page.getByRole('button', { name: 'Window preview' }).click();
  await expect(d.getByRole('img')).toHaveCount(0);
  await expect(d.getByText(/Frame position:/)).toHaveCount(0);
  expect(posts).toEqual([]);
});
for (const [name, fixture] of Object.entries({
  monitor: { surface: 'monitor' }, tab: { surface: 'browser' }, unknown: { surface: null }, audio: { surface: 'window', audio: true },
})) test('rejects and stops ' + name + ' without showing pixels', async ({ page }) => {
  const d = await open(page, fixture);
  await d.getByRole('button', { name: 'Choose a window' }).click();
  await expect(d.getByText(/^No preview:/)).toBeVisible();
  await expect(d.getByRole('img')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__windowTest.stopped)).toBe(name === 'audio' ? 2 : 1);
});
test('late picker resolution after close is stopped and cannot resurrect preview', async ({ page }) => {
  const d = await open(page, { surface: 'window', delay: true });
  await d.getByRole('button', { name: 'Choose a window' }).click();
  await d.getByRole('button', { name: 'Close preview' }).click();
  await page.evaluate(() => (window as any).__windowTest.resolve());
  await expect.poll(() => page.evaluate(() => (window as any).__windowTest.stopped)).toBe(1);
  await expect(d).toHaveCount(0);
});
test('denied and unsupported pickers never yield an image', async ({ page }) => {
  const d = await open(page, { surface: 'window', reject: true });
  await d.getByRole('button', { name: 'Choose a window' }).click();
  await expect(d.getByText(/cancelled or denied/)).toBeVisible();
  await expect(d.getByRole('img')).toHaveCount(0);
});
test('unavailable WebView offers no capture action', async ({ page }) => {
  const d = await open(page, { surface: 'window', unavailable: true });
  await expect(d.getByText(/unavailable in this host/)).toBeVisible();
  await expect(d.getByRole('button', { name: 'Choose a window' })).toHaveCount(0);
});
test('hiding the document clears a captured frame without another request', async ({ page }) => {
  const d = await open(page, { surface: 'window' });
  await d.getByRole('button', { name: 'Choose a window' }).click();
  await expect(d.getByRole('img')).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete (document as any).hidden;
  });
  await expect(d).toHaveCount(0);
  await page.getByRole('button', { name: 'Window preview' }).click();
  await expect(d.getByRole('img')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__windowTest.calls)).toBe(1);
});
test('closing and reopening the panel does not open a second pending system picker', async ({ page }) => {
  const preview = await open(page, { surface: 'window', delay: true });
  const choose = preview.getByRole('button', { name: 'Choose a window' });
  await choose.click();
  await preview.getByRole('button', { name: 'Close preview' }).click();
  await page.getByRole('button', { name: 'Window preview' }).click();

  await choose.click();
  const beforeDismissal = await page.evaluate(() => {
    const fixture = (window as any).__windowTest;
    fixture.resolve();
    return fixture.calls;
  });
  expect(beforeDismissal).toBe(1);
  await expect(preview.getByText(/Dismiss the previous system picker/)).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__windowTest.stopped)).toBe(1);
  await expect(preview.getByRole('img')).toHaveCount(0);

  await choose.click();
  await page.evaluate(() => (window as any).__windowTest.resolve());
  await expect(preview.getByRole('img')).toBeVisible();
  expect(await page.evaluate(() => {
    const fixture = (window as any).__windowTest;
    return { calls: fixture.calls, stopped: fixture.stopped };
  })).toEqual({ calls: 2, stopped: 2 });
});
