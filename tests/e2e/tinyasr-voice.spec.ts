import {test, expect, type Page} from '@playwright/test';
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
const modelRoot='https://raw.githubusercontent.com/dkaraush/tinyasr/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/models/';
const open=async(page:Page)=>{
  await page.goto(app);await page.getByRole('button',{name:/skip setup/i}).click();
  await page.getByPlaceholder('Describe your next objective...').fill('Existing draft.');
  await page.getByRole('button',{name:'Voice dictation',exact:true}).click();
};
test('TinyASR is passive until explicitly loaded and rejects a damaged model without recording',async({page})=>{
  const actions:string[]=[];
  await page.route('**/*',route=>{
    const req=route.request();if(new URL(req.url()).origin===new URL(app).origin)return route.continue();
    actions.push(req.method()+' '+req.url());
    if(req.url()===modelRoot+'en-ru-uk.tzf.gz')return route.fulfill({body:'bad model',headers:{'access-control-allow-origin':'*'}});
    return route.abort();
  });
  await open(page);expect(actions).toEqual([]);
  await page.getByRole('button',{name:/Load TinyASR/}).click();
  await expect(page.getByRole('alert').filter({hasText:'TinyASR could not load'})).toBeVisible();
  expect(actions).toEqual(['GET '+modelRoot+'en-ru-uk.tzf.gz']);
  await expect(page.getByRole('button',{name:'Record with TinyASR'})).toHaveCount(0);
  await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('Existing draft.');
});

const models=process.env.MANUS_TINYASR_MODEL_DIR,wav=process.env.MANUS_TINYASR_HELLO_WAV;
test('real TinyASR: English WAV to editable draft, offline reuse and Urdu model readiness',async({page})=>{
  test.skip(!models||!wav,'Provide the two upstream packs and generated canonical Hello world WAV.');
  test.setTimeout(120_000);
  const outside:string[]=[];
  await page.route('**/*',route=>{
    const req=route.request(),url=req.url();
    if(new URL(url).origin===new URL(app).origin && ['GET','HEAD'].includes(req.method()))return route.continue();
    outside.push(req.method()+' '+url);
    for(const file of ['en-ru-uk.tzf.gz','hi-mr-ur.tzf.gz'])if(req.method()==='GET'&&url===modelRoot+file){
      return route.fulfill({path:join(models!,file),headers:{'access-control-allow-origin':'*','content-type':'application/octet-stream'}});
    }
    return route.abort();
  });
  await open(page);
  await page.getByRole('button',{name:/Load TinyASR/}).click();
  await expect(page.getByRole('button',{name:'Record with TinyASR'})).toBeVisible({timeout:30000});
  const choose=page.waitForEvent('filechooser');await page.getByRole('button',{name:'Choose local PCM WAV'}).click();
  await (await choose).setFiles(wav!);
  await page.getByRole('button',{name:'Transcribe on device to draft'}).click();
  const draft=page.getByPlaceholder('Describe your next objective...');
  await expect(draft).toHaveValue(/^Existing draft\.\s+Hello world\.$/i,{timeout:30000});
  console.log('Actual TinyASR draft:',await draft.inputValue());
  await page.getByRole('button',{name:'Voice dictation',exact:true}).click();
  await page.getByRole('button',{name:/Load TinyASR/}).click();
  await expect(page.getByRole('button',{name:'Record with TinyASR'})).toBeVisible({timeout:30000});
  await page.getByLabel('TinyASR speech language').selectOption('ur');
  await page.getByRole('button',{name:/Load TinyASR/}).click();
  await expect(page.getByRole('button',{name:'Record with TinyASR'})).toBeVisible({timeout:30000});
  expect(outside).toEqual(['GET '+modelRoot+'en-ru-uk.tzf.gz','GET '+modelRoot+'hi-mr-ur.tzf.gz']);
});

test('real TinyASR: generated microphone speech is reviewed before entering the draft',async({page})=>{
  test.skip(!models||!wav||process.env.MANUS_TINYASR_FAKE_MIC!=='1','Explicit synthetic browser audio only.');
  test.setTimeout(120000);
  // Install the test-only speech stream instead of ever opening a physical device.
  const fixture=await readFile(wav!);expect(fixture.byteLength).toBeLessThan(960045);
  await page.addInitScript(encoded=>{
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
      const context=new AudioContext({sampleRate:16000}),destination=context.createMediaStreamDestination();
      const raw=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
      const buffer=await context.decodeAudioData(raw.buffer),source=context.createBufferSource();
      source.buffer=buffer;source.connect(destination);await context.resume();
      source.start(context.currentTime+0.7);
      return destination.stream;
    }});
  },fixture.toString('base64'));
  const outbound:string[]=[];
  await page.route('**/*',r=>{
    if(new URL(r.request().url()).origin===new URL(app).origin&&r.request().method()==='GET')return r.continue();
    outbound.push(r.request().method()+' '+r.request().url());
    if(r.request().method()==='GET'&&r.request().url()===modelRoot+'en-ru-uk.tzf.gz')
      return r.fulfill({path:join(models!,'en-ru-uk.tzf.gz'),headers:{'access-control-allow-origin':'*','content-type':'application/octet-stream'}});
    return r.abort();
  });
  await open(page);await page.getByRole('button',{name:/Load TinyASR/}).click();
  await page.getByRole('button',{name:'Record with TinyASR'}).click();
  const stop=page.getByRole('button',{name:'Stop recording'});await expect(stop).toBeVisible();
  await page.waitForTimeout(3900);await stop.click();
  const draft=page.getByPlaceholder('Describe your next objective...');
  await expect(draft).toHaveValue('Existing draft.');
  await expect(page.getByRole('button',{name:'Transcribe on device to draft'})).toBeVisible();
  await page.getByRole('button',{name:'Transcribe on device to draft'}).click();
  await expect(draft).toHaveValue(/^Existing draft\..*hello world/is,{timeout:30000});
  console.log('Actual synthetic-microphone TinyASR draft:',await draft.inputValue());
  expect(outbound).toEqual(['GET '+modelRoot+'en-ru-uk.tzf.gz']);
});
