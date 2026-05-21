import { chromium } from '@playwright/test';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();

  page.on('console', msg => console.log(`[BROWSER CONSOLE] ${msg.type()}: ${msg.text()}`));
  page.on('pageerror', error => console.log(`[BROWSER ERROR] ${error.message}`));

  console.log('Navigating to http://127.0.0.1:5173...');
  try {
    await page.goto('http://127.0.0.1:5173', { waitUntil: 'networkidle', timeout: 10000 });
  } catch (e) {
    console.log('Navigation error:', e.message);
  }
  
  await browser.close();
})();
