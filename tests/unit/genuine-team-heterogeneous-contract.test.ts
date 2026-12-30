import {describe,it,expect} from 'vitest';
import vectors from './fixtures/assigned-slug-vectors.json';
import {SlugifyTool,WordCountTool} from '../../src/tools/utilities';
import {prepareUtilityInput} from '../../src/tools/utilityInput';
import {readPlan,checkAnswer,checkProposal} from '../../src/agent-core/genuineTeamContracts';
import {assignedWorkerReplySchema,projectWorkerMessages} from '../../src/agent-core/genuineTeamWorkerMessages';

// Pure compatibility and contract tests. The direct wrapper calls in this
// file bypass actual registry/permission intentionally, as unit tests.
// A scalar, a matching slug or a parser success is never native authority.
function proposedScalarProjection(text:string):string{
  // Pin this projection to independently verified ECMAScript Unicode
  // behavior, not a general normalization or transliteration algorithm.
  let out='',separator=false;
  const emit=(token:string)=>{if(separator&&out)out+='-';out+=token;separator=false;};
  for(const ch of text){
    const cp=ch.codePointAt(0)!;
    if(cp>=65&&cp<=90)emit(String.fromCodePoint(cp+32));
    else if(cp>=97&&cp<=122||cp>=48&&cp<=57)emit(ch);
    else if(cp===0x212a)emit('k');
    else if(cp===0x130){emit('i');separator=true;}
    else separator=true;
  }
  return out;
}
const countLiteral='red fox';
const plan=(slugLiteral:string)=>readPlan(JSON.stringify({mode:'team',assignments:[
  {title:'Independent word-count helper A',task:'Use the assigned utility on the exact submitted literal and report the observed scalar.',tools:['Utility.wordCount'],literalText:countLiteral},
  {title:'Independent slug helper B',task:'Use the assigned utility on the exact submitted literal and report the observed scalar.',tools:['Utility.slugify'],literalText:slugLiteral}
]}));
describe('heterogeneous count/slug parser and actual ordinary slug semantic oracle',()=>{
  for(const row of vectors.vectors)it(row.id,async()=>{
    const text='utf16' in row&&Array.isArray(row.utf16)?String.fromCharCode(...row.utf16):row.text!;
    const input=prepareUtilityInput(SlugifyTool,{text});
    expect(input&&!('error' in input)).toBe(true);
    if(!input||'error' in input)throw Error('Unexpected ordinary slug input refusal');
    expect(input.input.text).toBe(text);expect(JSON.parse(input.json)).toEqual({text});
    const result=await SlugifyTool.execute(input.input,{} as never);
    expect(result).toMatchObject({success:true,output:row.expectedOrdinarySlug});
    expect(proposedScalarProjection(text)).toBe(row.expectedOrdinarySlug);
    if(!row.assignedEligible){expect(()=>plan(text)).toThrow();return;}
    const [a,b]=plan(text).assignments;expect(a.tool).toBe('Utility.wordCount');expect(a.literal).toBe(countLiteral);
    expect(b.tool).toBe('Utility.slugify');expect(b.literal).toBe(text);
    expect(()=>checkProposal(JSON.stringify({kind:'use',tool:'Utility.slugify',text}),b)).not.toThrow();
    expect(typeof result.output).toBe('string');
    const slug=result.output as string;expect(slug.length).toBeLessThanOrEqual(1024);
    expect(slug).toMatch(/^(?:[a-z0-9]+(?:-[a-z0-9]+)*)?$/);
    expect(assignedWorkerReplySchema(b,'answer',slug).properties).toEqual({answer:{type:'string'}});
    expect(()=>checkAnswer(JSON.stringify({answer:slug}),slug)).not.toThrow();
  });
  for(const row of vectors.invalidUtf8)it(row.id+' is not valid input for a native scalar slug',()=>{
    expect(()=>new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(row.bytes))).toThrow();
  });
  it('all Unicode scalar lowercase mappings with ASCII output and their surrounding ASCII context match the proposed test-only projection',()=>{
    const asciiContributors:number[]=[];const differing:number[]=[];
    const actual=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
    for(let cp=0;cp<=0x10ffff;cp++){
      if(cp>=0xd800&&cp<=0xdfff)continue;
      const ch=String.fromCodePoint(cp),context='A'+ch+'Z';
      if(cp>=0x80&&/[a-z0-9]/.test(ch.toLowerCase()))asciiContributors.push(cp);
      if(actual(ch)!==proposedScalarProjection(ch)||actual(context)!==proposedScalarProjection(context))differing.push(cp);
    }
    expect(asciiContributors).toEqual([0x130,0x212a]);expect(differing).toEqual([]);
  });
  it('typed heterogeneous observations distinguish number 2 from string "2" and keep each approved literal/tool and prompt separate',async()=>{
    const [a,b]=plan('2!').assignments;
    const [count,slug]=await Promise.all([WordCountTool.execute({text:a.literal},{} as never),SlugifyTool.execute({text:b.literal},{} as never)]);
    expect(count).toMatchObject({success:true,output:2});expect(slug).toMatchObject({success:true,output:'2'});
    expect(assignedWorkerReplySchema(a,'answer',2).properties).toEqual({answer:{type:'number'}});
    expect(assignedWorkerReplySchema(b,'answer','2').properties).toEqual({answer:{type:'string'}});
    for(const [member,sibling] of [[a,b],[b,a]]){
      expect(()=>checkProposal(JSON.stringify({kind:'use',tool:sibling.tool,text:member.literal}),member)).toThrow();
      expect(()=>checkProposal(JSON.stringify({kind:'use',tool:member.tool,text:sibling.literal}),member)).toThrow();
      const data=JSON.parse(projectWorkerMessages(member,'propose')[1].content);
      expect(data).toEqual({title:member.title,task:member.task,tool:member.tool,literalText:member.literal});
    }
    expect(()=>checkAnswer('{"answer":"2"}',2)).toThrow();expect(()=>checkAnswer('{"answer":2}','2')).toThrow();
    expect(()=>checkAnswer('{"answer":null}','')).toThrow();expect(()=>checkAnswer('{"answer":""}','')).not.toThrow();
    expect(()=>checkProposal(JSON.stringify({kind:'use',tool:'Utility.slugify',text:'éx'}),plan('e\u0301x').assignments[1])).toThrow();
    expect(assignedWorkerReplySchema(b,'answer','').properties).toEqual({answer:{type:'string'}});
  });
});
