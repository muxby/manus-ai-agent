import { test, expect } from '@playwright/test';
test('default model response renders literal inert output and only copies on explicit user action',async({page})=>{
  const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
  const output=[
    '[ordinary](https://example.invalid/path?synthetic=1)',
    '[mail](mailto:fixture@example.invalid) [relative](../fixture) [scheme](custom:fixture)',
    '![image](https://example.invalid/never-load.png)',
    '<script>fixture_marker</script><img src="https://example.invalid/raw.png">',
    '| Field | Value |\n| --- | --- |\n| fixture | shown |',
    '~~~js\nconst EXACT_MARKDOWN_FIXTURE = 42;\n~~~',
  ].join('\n\n');
  const external:string[]=[];
  const inference:string[]=[];
  await page.route('**/*',route=>{
    const destination=new URL(route.request().url());
    if(/\/api\/(chat|generate)|\/chat\/completions|messages$|generateContent/.test(destination.pathname)&&route.request().method()==='POST')inference.push(destination.origin);
    if(destination.origin===new URL(url).origin)return route.continue();
    external.push(destination.origin);return route.abort();
  });
  await page.addInitScript(content=>{
    if(sessionStorage.getItem('markdown-policy-fixture'))return;
    sessionStorage.setItem('markdown-policy-fixture','yes');localStorage.clear();
    localStorage.setItem('ai-agent-settings',JSON.stringify({state:{onboarding_complete:true,shownTips:[],
      modelConfig:{provider:'ollama',model:'qwen2.5:1.5b',maxTokens:256,temperature:0},fallbackProviderIds:[]},version:0}));
    localStorage.setItem('manus-agent-store',JSON.stringify({state:{sessions:[{id:'markdown_fixture',title:'Synthetic output',status:'completed',timestamp:Date.now()}],currentSessionId:'markdown_fixture'},version:0}));
    localStorage.setItem('manus-transcript-store',JSON.stringify({state:{messagesBySession:{markdown_fixture:[{id:'fixture_output',role:'assistant',content,timestamp:Date.now(),source:'agent'}]},eventsBySession:{},summariesBySession:{}},version:0}));
    // Test the explicit user-click writer path without touching the real OS clipboard.
    (window as any).syntheticClipboardWrites=[];
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(text:string)=>{(window as any).syntheticClipboardWrites.push(text);}}});
  },output);
  await page.goto(url);
  const message=page.locator('[data-index]').filter({has:page.getByRole('button',{name:'Copy response text'})});
  await expect(message).toContainText('https://example.invalid/path?synthetic=1');
  await expect(message).toContainText('link blocked');
  await expect(message).toContainText('Image not loaded: image');
  await expect(message).toContainText('https://example.invalid/never-load.png');
  await expect(message).toContainText('const EXACT_MARKDOWN_FIXTURE = 42;');
  await expect(message).toContainText('<script>fixture_marker</script>');
  await expect(message.locator('a[href],img,iframe,script,object,embed,video,audio,source,link')).toHaveCount(0);
  await expect(message.locator('table')).toHaveCount(1);
  expect(external).not.toContain('https://example.invalid');
  expect(await page.evaluate(()=>(window as any).syntheticClipboardWrites)).toEqual([]);
  await message.getByRole('button',{name:'Copy response text'}).click();
  await expect(message.getByRole('status')).toHaveText('Copied.');
  expect(await page.evaluate(()=>(window as any).syntheticClipboardWrites)).toEqual([output]);
  expect(external).not.toContain('https://example.invalid');
  expect(inference).toEqual([]);
});
