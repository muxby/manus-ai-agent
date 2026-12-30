import {expect,it} from 'vitest';
import {encodeComposerBrief,composerQuotedWordCountPair,composerQuotedWordCount} from '../../src/agent-core/composerBrief';
import {prepareHeldCountPairSourceData} from '../../src/agent-core/genuineTeamDefaultRoute';
import {WordCountTool,SlugifyTool} from '../../src/tools/utilities';
import {bindHeldSelectedAssignedRoot,bindHeldSelectedCountPairSource} from '../../src/agent-core/heldAssignedRoot';
import {beginOwnedRunStop,bindOwnedRunnerController,captureOwnedRunLifetime,finishOwnedRunStop} from '../../src/agent-core/ownedRunStop';
const context=['Manus command brief','Agent profile: Auto Pilot - Choose the best strategy. Keep edits scoped, explain decisions briefly, and verify with the strongest available checks.',
  'Mode: Auto - Choose the best execution strategy for the task.','Enabled context:',
  '- Workspace: Use only files selected for this session. Workspace reads follow their approval rules; a separate desktop output folder allows new text files only after both confirmations.'].join('\n');
const pair='Please count the words separately in "red fox" and "blue heron takes flight".';
const brief=(objective:string)=>encodeComposerBrief({objective,context});
const offered=[WordCountTool,SlugifyTool],local={provider:'ollama',model:'qwen2.5:1.5b',endpoint:'http://127.0.0.1:11434'};
const make=(s:string)=>prepareHeldCountPairSourceData(brief(s),local,offered,n=>offered.find(t=>t.name===n));
it('prepares two exact distinct literals for one fixed selected recipient; it is data, not a utility candidate',()=>{
  const data=make(pair);expect(data).toEqual({literals:['red fox','blue heron takes flight'],recipient:local});
  expect(Object.isFrozen(data)).toBe(true);expect(Object.isFrozen(data?.recipient)).toBe(true);expect(Object.isFrozen(data?.literals)).toBe(true);
  expect(composerQuotedWordCount(brief(pair))).toBeUndefined();expect(composerQuotedWordCountPair(brief('Count the words in "red fox".'))).toBeUndefined();
  expect(composerQuotedWordCountPair(brief('Count the words separately in "a and b" and "it said \\"go\\"".'))).toEqual(['a and b','it said "go"']);
});
it('declines duplicate, amended, unsupported or private-context forms; never splits text by guessing',()=>{
  for(const s of ['Count the words separately in "same" and "same".','Count the words separately in "same" and "\\u0073ame".',
    pair+' Then send a file.','Count the words separately in "a" and "b" and "c".','/review '+pair,'Count the words separately in "a" and "x\\ny".',
    'Count the words separately in "a" and "'+'東'.repeat(342)+'".'])expect(make(s)).toBeNull();
  expect(composerQuotedWordCountPair(pair)).toBeUndefined();
  expect(composerQuotedWordCountPair(encodeComposerBrief({objective:pair,context,attachmentCount:1}))).toBeUndefined();
  expect(composerQuotedWordCountPair(encodeComposerBrief({objective:pair,context:context+'\nPrivate file: hidden'}))).toBeUndefined();
  expect(composerQuotedWordCountPair(brief(pair).replace('{"objective":','{"objective":"different","objective":'))).toBeUndefined();
});
it('will not accept an untagged/remote model, omitted genuine registry tool or a copied wrapper',()=>{
  for(const l of [{...local,model:'qwen2.5'},{...local,endpoint:'http://example.invalid:11434'},{...local,provider:'other'}])
    expect(prepareHeldCountPairSourceData(brief(pair),l,offered,()=>WordCountTool)).toBeNull();
  expect(prepareHeldCountPairSourceData(brief(pair),local,[SlugifyTool],()=>WordCountTool)).toBeNull();
  expect(prepareHeldCountPairSourceData(brief(pair),local,offered,()=>({...WordCountTool}))).toBeNull();
});
it.each(['single','pair'] as const)('a refused %s source burns the same actual runner attempt before the other mode',mode=>{
  const root={sessionId:'pair-source-attempt',runId:mode},ac=new AbortController();beginOwnedRunStop(root);
  try{
    const lifetime=captureOwnedRunLifetime(root)!,runner=bindOwnedRunnerController(lifetime,root,ac)!;
    let reads=0;
    const bad={runner,get root(){reads++;throw Error('deliberately invalid source');}} as never;
    const first=mode==='single'?bindHeldSelectedAssignedRoot:bindHeldSelectedCountPairSource;
    const other=mode==='pair'?bindHeldSelectedAssignedRoot:bindHeldSelectedCountPairSource;
    expect(first(bad)).toBeNull();expect(reads).toBe(1);expect(other(bad)).toBeNull();expect(reads).toBe(1);
  }finally{finishOwnedRunStop(root);}
});
