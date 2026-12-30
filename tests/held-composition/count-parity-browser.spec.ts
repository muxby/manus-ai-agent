import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
// Playwright's Node ESM loader does not infer bare JSON import attributes.
const corpus=JSON.parse(readFileSync(new URL('../unit/fixtures/assigned-word-count-vectors.json',import.meta.url),'utf8')) as typeof import('../unit/fixtures/assigned-word-count-vectors.json');

// Real bundled-source browser compatibility against the same exact corpus
// the native standalone verifier consumes. No native root/provider, no
// interactive tool grant, and no real operation/audit/receipt issuance.
test('actual renderer browser preserves native count comparison vectors and assigned source category fence',async({page})=>{
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(app).origin,posts:string[]=[];
  await page.route('**/*',route=>{
    const req=route.request();if(new URL(req.url()).origin===origin&&['GET','HEAD'].includes(req.method()))return route.continue();
    if(req.method()==='POST')posts.push(new URL(req.url()).origin);return route.abort();
  });
  await page.addInitScript(()=>{
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:['tip1','tip2','tip3']}}));
    localStorage.setItem('manus-task-queue-store',JSON.stringify({version:0,state:{tasks:[],runnerEnabled:false}}));
  });
  await page.goto(app);
  const actual=await page.evaluate(async({paths,vectors,invalidUtf8})=>{
    const [util,input,brief,team]=await Promise.all(paths.map(p=>import(p)));
    const context=['Manus command brief','Agent profile: Auto Pilot - Choose the best strategy. Keep edits scoped, explain decisions briefly, and verify with the strongest available checks.',
      'Mode: Auto - Choose the best execution strategy for the task.','Enabled context:',
      '- Workspace: Use only files selected for this session. Workspace reads follow their approval rules; a separate desktop output folder allows new text files only after both confirmations.'].join('\n');
    const findings=[];
    for(const v of vectors){
      const text='utf16' in v&&Array.isArray(v.utf16)?String.fromCharCode(...v.utf16):v.text!;
      const prepared=input.prepareUtilityInput(util.WordCountTool,{text});
      if(!prepared||'error' in prepared)throw Error('Ordinary tool input refused '+v.id);
      const result=await util.WordCountTool.execute(prepared.input,{});
      const json=JSON.stringify(text),payload=brief.encodeComposerBrief({objective:'Count the words separately in '+json+' and "selected-independent-anchor".',context});
      const pair=brief.composerQuotedWordCountPair(payload);
      let planText;
      try{planText=team.readPlan(JSON.stringify({mode:'team',assignments:[{title:'Word-count helper',task:'Count these words',tools:['Utility.wordCount'],literalText:text}]})).assignments[0].literal;}catch{}
      if(!result.success||result.output!==v.expectedOrdinaryCount||prepared.input.text!==text||JSON.parse(prepared.json).text!==text||
        (pair!==undefined)!==v.assignedEligible||(planText!==undefined)!==v.assignedEligible||
        (v.assignedEligible&&(pair[0]!==text||planText!==text)))findings.push(v.id);
    }
    for(const v of invalidUtf8){
      try{new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(v.bytes));findings.push(v.id);}catch{}
    }
    // Enumerate actual browser regex category fence and whitespace without
    // assuming its V8 Unicode version equals Node or the native regex crate.
    const forbidden:number[][]=[],separators:number[]=[];
    let start=-1;
    for(let cp=0;cp<=0x10ffff;cp++){
      const ch=String.fromCodePoint(cp),no=/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(ch);
      if(no&&start<0)start=cp;
      if(!no&&start>=0){forbidden.push([start,cp-1]);start=-1;}
      if(/\s/u.test(ch))separators.push(cp);
    }
    if(start>=0)forbidden.push([start,0x10ffff]);
    return {findings,vectors:vectors.length,invalidUtf8:invalidUtf8.length,forbidden,separators};
  },{paths:['/src/tools/utilities/index.ts','/src/tools/utilityInput.ts','/src/agent-core/composerBrief.ts','/src/agent-core/genuineTeamContracts.ts'],
    vectors:corpus.vectors,invalidUtf8:corpus.invalidUtf8});
  const forbidden:number[][]=[];const separators:number[]=[];let start=-1;
  for(let cp=0;cp<=0x10ffff;cp++){
    const ch=String.fromCodePoint(cp),no=/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(ch);
    if(no&&start<0)start=cp;
    if(!no&&start>=0){forbidden.push([start,cp-1]);start=-1;}
    if(/\s/u.test(ch))separators.push(cp);
  }
  if(start>=0)forbidden.push([start,0x10ffff]);
  expect(actual).toEqual({findings:[],vectors:102,invalidUtf8:5,forbidden,separators});
  expect(posts).toEqual([]);
});
