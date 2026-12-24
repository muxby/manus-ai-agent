import type { Page } from '@playwright/test';

const configured = new URL(process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000');
if (configured.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(configured.hostname)
    || configured.username || configured.password || configured.search || configured.hash || configured.pathname !== '/') {
  throw new Error('This synthetic fixture requires a literal local HTTP app origin.');
}
export const isolatedPreviewUrl = configured.origin;

export async function allowOnlyPreviewAssets(page: Page) {
  const unexpected: string[] = [];
  await page.route('**/*', route => {
    const request = route.request();
    const target = new URL(request.url());
    if (target.origin === isolatedPreviewUrl && ['GET', 'HEAD'].includes(request.method())) return route.continue();
    unexpected.push(request.method() + ' ' + target.origin);
    return route.abort();
  });
  return unexpected;
}

export async function seedPreviewSettings(page: Page) {
  await page.addInitScript(() => {
    const seed = (key: string, state: object) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ version: 0, state }));
    };
    seed('ai-agent-settings', {
      onboarding_complete: true, shownTips: ['tip1', 'tip2', 'tip3'], fallbackProviderIds: [],
      modelConfig: { provider: 'ollama', model: 'synthetic-ui-only', baseUrl: 'http://127.0.0.1:11988', maxTokens: 256, temperature: 0 },
      providerAccessPoints: { ollama: 'http://127.0.0.1:11988' },
    });
    seed('manus-task-queue-store', { tasks: [], runnerEnabled: false });
  });
}
