import { test, expect } from '@playwright/test';

const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
const origin = new URL(url).origin;
const endpoint = 'http://localhost:11434';
const selectedModel = 'qwen2.5:1.5b';
const objective = 'Summarize this synthetic onboarding fixture.';
const draft = '/text '+objective;
const fixtureAnswer = 'A draft becomes a task only after Send.';

test.describe('Onboarding Flow', () => {
  test('local no-key setup preserves the draft and only runs it after explicit submission', async ({ page }) => {
    const requests: Array<{method:string; url:string}> = [];
    const chat: Array<{model:string; messages:Array<{role:string;content:string}>}> = [];
    await page.route('**/*', route => {
      const request = route.request();
      const address = new URL(request.url());
      if (address.origin === origin) return route.continue();
      requests.push({method:request.method(),url:address.href});
      if (request.method() === 'GET' && address.href === endpoint+'/api/tags') {
        return route.fulfill({json:{models:[{name:'test-model:latest'},{name:selectedModel}]}});
      }
      if (request.method() === 'POST' && address.href === endpoint+'/api/chat') {
        chat.push(request.postDataJSON());
        return route.fulfill({contentType:'application/x-ndjson',body:[
          JSON.stringify({done:false,message:{content:fixtureAnswer}}),
          JSON.stringify({done:true}),
        ].join('\n')+'\n'});
      }
      return route.abort();
    });
    await page.goto(url);

    await expect(page.getByText('Welcome to AI Agent')).toBeVisible();
    await page.getByRole('button',{name:'Get Started',exact:true}).click();

    await expect(page.getByText('Choose Your Model')).toBeVisible();
    await expect(page.getByLabel('Cloud API key')).toBeDisabled();
    await page.getByRole('button',{name:/^Ollama \(Local\)/}).click();
    await expect(page.getByLabel('Cloud API key')).toHaveCount(0);
    const advance = page.getByRole('button',{name:'Continue',exact:true});
    await expect(advance).toBeDisabled();
    expect(requests).toEqual([]);
    await page.getByRole('button',{name:'Find Ollama models',exact:true}).click();
    await expect(page.getByRole('status')).toContainText('Found 2 local model(s).');
    await expect(advance).toBeDisabled();
    await page.getByRole('combobox',{name:'Choose a local Ollama model'}).selectOption(selectedModel);
    await advance.click();

    await expect(page.getByRole('heading',{name:'Permissions',exact:true})).toBeVisible();
    await expect(page.getByText('Setup does not grant the agent access to your files or desktop.')).toBeVisible();
    await expect(page.getByText('A separate system confirmation is required.',{exact:false})).toBeVisible();
    await expect(page.getByRole('button',{name:/Filesystem Access|Browser Automation|Shell Commands/})).toHaveCount(0);
    await advance.click();
    expect(requests).toEqual([{method:'GET',url:endpoint+'/api/tags'}]);

    await expect(page.getByRole('heading',{name:'First Task',exact:true})).toBeVisible();
    const draftInput = page.getByRole('textbox',{name:'First task draft'});
    const review = page.getByRole('button',{name:'Review setup',exact:true});
    await draftInput.fill(draft);
    await review.click();

    await expect(page.getByText("You're All Set!")).toBeVisible();
    await page.getByRole('button',{name:'Back',exact:true}).click();
    await expect(draftInput).toHaveValue(draft);
    await review.click();
    await page.getByRole('button',{name:'Open workspace with draft',exact:true}).click();
    await expect(page.getByText('Manus Command Deck')).toBeVisible();
    const composer = page.getByPlaceholder('Describe your next objective...');
    await expect(composer).toHaveValue(draft);
    expect(chat).toEqual([]);
    await page.reload();
    await expect(page.getByText('Manus Command Deck')).toBeVisible();
    await expect(page.getByText('Welcome to AI Agent')).toHaveCount(0);
    await expect(composer).toHaveValue(draft);
    expect(chat).toEqual([]);
    const preference = await page.evaluate(() => JSON.parse(localStorage.getItem('ai-agent-settings')!).state);
    expect(preference).toMatchObject({
      onboarding_complete:true,
      modelConfig:{provider:'ollama',model:selectedModel,baseUrl:endpoint},
      providerAccessPoints:{ollama:endpoint},
    });
    expect(preference.modelConfig).not.toHaveProperty('apiKey');
    await composer.press('Enter');
    await expect(page.getByText(fixtureAnswer,{exact:true}).first()).toBeVisible();
    expect(chat).toHaveLength(1);
    expect(chat[0].model).toBe(selectedModel);
    expect(chat[0].messages.at(-1)).toEqual({role:'user',content:objective});
    expect(requests).toEqual([
      {method:'GET',url:endpoint+'/api/tags'},
      {method:'GET',url:endpoint+'/api/tags'},
      {method:'POST',url:endpoint+'/api/chat'},
    ]);
  });

  test('can skip onboarding directly to workspace', async ({ page }) => {
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(url);
    await page.getByRole('button',{name:'Skip Setup',exact:true}).click();
    await expect(page.getByText('Manus Command Deck')).toBeVisible();
  });
});
