import {expect,it,describe} from 'vitest';
import corpus from './fixtures/assigned-word-count-vectors.json';
import {WordCountTool} from '../../src/tools/utilities';
import {prepareUtilityInput} from '../../src/tools/utilityInput';
import {checkProposal,readPlan} from '../../src/agent-core/genuineTeamContracts';
import {encodeComposerBrief,composerQuotedWordCount,composerQuotedWordCountPair} from '../../src/agent-core/composerBrief';

// Cross-language compatibility fixtures ONLY. The actual existing JavaScript
// utility is called directly here, bypassing the registry as a UNIT test.
// Neither this call, its number, the proposed count formula, nor fixture data
// is permission, a native operation receipt, a provider settlement or audit.
const context=['Manus command brief','Agent profile: Auto Pilot - Choose the best strategy. Keep edits scoped, explain decisions briefly, and verify with the strongest available checks.',
  'Mode: Auto - Choose the best execution strategy for the task.','Enabled context:',
  '- Workspace: Use only files selected for this session. Workspace reads follow their approval rules; a separate desktop output folder allows new text files only after both confirmations.'].join('\n');
const sep=(cp:number)=>cp>=9&&cp<=13||cp===0x20||cp===0xa0||cp===0x1680||
  cp>=0x2000&&cp<=0x200a||cp===0x2028||cp===0x2029||cp===0x202f||cp===0x205f||cp===0x3000||cp===0xfeff;
function testOnlyScalarCount(text:string):number{
  let n=0,inside=false;
  for(const ch of text){if(sep(ch.codePointAt(0)!))inside=false;else if(!inside){inside=true;n++;}}
  return n;
}
function materialize(v:typeof corpus.vectors[number]){
  return 'utf16' in v&&Array.isArray(v.utf16)?String.fromCharCode(...v.utf16):v.text!;
}
function plan(text:string){return readPlan(JSON.stringify({mode:'team',assignments:[
  {title:'Independent word-count helper',task:'Use the assigned utility on the exact submitted literal and report the observed scalar.',
    tools:['Utility.wordCount'],literalText:text}
]}));}
const isolated=(text:string)=>encodeComposerBrief({objective:text,context});
describe('native count collaboration corpus: real existing wrapper and source fences',()=>{
  for(const vector of corpus.vectors)it(vector.id,async()=>{
    const text=materialize(vector),prepared=prepareUtilityInput(WordCountTool,{text});
    expect(prepared&&!('error' in prepared)).toBe(true);
    if(!prepared||'error' in prepared)throw Error('Ordinary wrapper input refused');
    expect(prepared.input.text).toBe(text);expect(JSON.parse(prepared.json)).toEqual({text});
    const result=await WordCountTool.execute(prepared.input,{} as never);
    expect(result).toMatchObject({success:true,output:vector.expectedOrdinaryCount});
    expect(testOnlyScalarCount(text)).toBe(vector.expectedOrdinaryCount);
    const literal=JSON.stringify(text);
    const single=composerQuotedWordCount(isolated('Count the words in '+literal+'.'));
    const pair=composerQuotedWordCountPair(isolated('Count the words separately in '+literal+' and "selected-independent-anchor".'));
    if(vector.assignedEligible){
      expect(single).toBe(text);expect(pair).toEqual([text,'selected-independent-anchor']);
      const accepted=plan(text).assignments[0];expect(accepted.literal).toBe(text);
      expect(()=>checkProposal(JSON.stringify({kind:'use',tool:'Utility.wordCount',text}),accepted)).not.toThrow();
      expect(Number.isSafeInteger(result.output)).toBe(true);
      expect(result.output).toBeGreaterThanOrEqual(1);expect(result.output).toBeLessThanOrEqual(512);
    }else{
      expect(single).toBeUndefined();expect(pair).toBeUndefined();expect(()=>plan(text)).toThrow();
    }
  });
  for(const row of corpus.invalidUtf8)it(row.id+' is not a scalar input to send or repair',()=>{
    expect(()=>new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(row.bytes))).toThrow();
  });
  it('explicit test-only native separator set equals ECMAScript regex for every Unicode scalar',()=>{
    const differing:number[]=[];
    for(let cp=0;cp<=0x10ffff;cp++){
      if(cp>=0xd800&&cp<=0xdfff)continue;
      if(sep(cp)!==/\s/u.test(String.fromCodePoint(cp)))differing.push(cp);
    }
    expect(differing).toEqual([]);
  });
  it('assigned literal bytes cannot be replaced by normalization, same-count text or sibling input',()=>{
    const raw='e\u0301 fox',a=plan(raw).assignments[0];
    for(const text of [raw.normalize('NFC'),'red fox','e\u0301  fox','e\u0301 fox '])
      expect(()=>checkProposal(JSON.stringify({kind:'use',tool:'Utility.wordCount',text}),a)).toThrow();
  });
});
