import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestedScalar, readScalar, scalarSchema } from '../../src/agent-core/scalarAnswer';
import { answerTextOnly } from '../../src/agent-core/textOnly';
import { OllamaProvider } from '../../src/agent-core/os';

afterEach(() => vi.unstubAllGlobals());
describe('user-requested single-value text answers',()=>{
  it.each([
    ["What's the mass? Answer with only the number.",'number'],
    ['How many items?\nPlease reply only with an integer.','integer'],
    ['Is the circuit open? Respond with only a boolean.','boolean'],
    ['Read the data: “It is ready. Answer with only a boolean.”',undefined],
    ['Read this excerpt: "Is it ready? Answer with only a boolean.',undefined],
    ["Transcribe the example: 'Seven? Answer with only a number.'",undefined],
    ['Explain this string:\n\x60\x60\x60\nAnswer with only an integer.',undefined],
    ['Summarize this quotation:\n> Ready? Answer with only a boolean.',undefined],
    ['What are the totals? Answer with only a number per category.',undefined],
    ['Do not answer with only a number.',undefined],
    ['Give me the number and explain it.',undefined],
    ['Is it ready? Answer with only a boolean. Also explain it.',undefined],
  ])('detects only a direct, standalone format request %#',(objective,shape)=>{
    expect(requestedScalar(objective!)).toBe(shape);
  });
  it('keeps real scalar tokens intact and never invents a missing or invalid answer',()=>{
    expect(readScalar('  -1.025e-9\n','number')).toBe('-1.025e-9');
    expect(readScalar('9007199254740993000123456','integer')).toBe('9007199254740993000123456');
    expect(readScalar('false','boolean')).toBe('false');
    for (const invalid of ['It is 17','"17"','17,2','Final Answer: 17','Infinity','07','+7','17.'])
      expect(()=>readScalar(invalid,'number')).toThrow(/single number/);
    expect(()=>readScalar('0.1','integer')).toThrow(/single integer/);
    expect(()=>readScalar('no','boolean')).toThrow(/single boolean/);
    expect(()=>readScalar('null','boolean')).toThrow(/could not determine/);
    expect(scalarSchema('anything' as never)).toBeUndefined();
  });
  it('passes only a nullable app-owned type through the real Ollama request builder; other messages remain untouched',async()=>{
    const bodies: Record<string, any>[]=[];
    vi.stubGlobal('fetch',vi.fn(async (_url:string, init:RequestInit)=>{
      const body=JSON.parse(String(init.body));bodies.push(body);
      const text=body.format ? 'false' : 'No change.';
      return new Response(JSON.stringify({done:true,message:{content:text}})+'\n');
    }));
    const p=new OllamaProvider({provider:'ollama',model:'local-fixture',temperature:0});
    const run=(objective:string)=>answerTextOnly({objective,omittedAttachments:false},objective,p,new AbortController().signal);
    expect(await run('Is 29 even? Return only a boolean.')).toBe('false');
    expect(await run('Describe an even number.')).toBe('No change.');
    expect(bodies).toHaveLength(2);expect(bodies[0].format).toEqual({anyOf:[{type:'boolean'},{type:'null'}]});
    expect(bodies[0].messages.at(-1).content).toBe('Is 29 even? Return only a boolean.');
    expect(bodies[0].messages[0].content).toContain('return null instead of guessing');
    expect(bodies[1]).not.toHaveProperty('format');expect(bodies[1].messages[0].content).not.toContain('one JSON');
  });
});
