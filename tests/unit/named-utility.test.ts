import { describe, it, expect, vi } from 'vitest';
import { Agent } from '../../src/agent-core/agent';
import { literalUtilityArguments } from '../../src/agent-core/namedUtility';
import { WordCountTool } from '../../src/tools/utilities';
import { ToolRegistry } from '../../src/tools/registry';
import type { Message, AgentEvent } from '../../src/agent-core/types';

const call=(text:string)=>'Action: Utility.wordCount\nAction Input: '+JSON.stringify({text});
const literal='Use Utility.wordCount with {"text":"black cat\\n white  fox."}';
const value='black cat\n white  fox.';
function setup(responses:string[]) {
  const requests:Message[][]=[], events:AgentEvent[]=[];
  const registry=new ToolRegistry();
  const execute=vi.spyOn(registry,'execute').mockResolvedValue({success:true,output:4,duration_ms:0});
  const agent = new Agent({async *chat(m:Message[]) {
    requests.push(m); yield {type:'text',text:responses.shift()||''};
  }},registry,null,e=>events.push(e));
  return {agent,requests,events,execute};
}
describe('argument fidelity for explicitly named built-in utilities',()=>{
  it('binds only complete exact literal arguments from the current objective',()=>{
    expect(literalUtilityArguments(WordCountTool,literal)).toEqual({text:value});
    for (const s of ['"'+literal+'"','Explain: '+literal,literal+' then also explain it',
      'Use Utility.wordCount on this text: {"text":"example"}', 'Use Utility.slugify with {"text":"blue"}'])
      expect(literalUtilityArguments(WordCountTool,s)).toBeUndefined();
    expect(literalUtilityArguments({...WordCountTool},literal)).toBeUndefined();
  });
  it('does not publish or execute a syntactically valid but different bound argument',async()=>{
    const x=setup([call('WRONG_SYNTHETIC_VALUE'),call(value),'4']);
    expect(await x.agent.run('Prior UI context marker.',{},[{role:'assistant',content:'History marker.'}],literal)).toBe('4');
    expect(x.execute).toHaveBeenCalledExactlyOnceWith('Utility.wordCount',{text:value},expect.anything());
    expect(x.events.filter(e=>e.type==='tool_call')).toHaveLength(1);
    expect(JSON.stringify([x.events,x.requests])).not.toContain('WRONG_SYNTHETIC_VALUE');
    expect(x.requests[0].at(-1)?.content).toBe(literal);
    expect(x.requests[0][0].content).toContain('Use previous data only if');
    expect(JSON.stringify(x.requests[0])).not.toContain('Prior UI context marker.');
    expect(x.requests[1].at(-1)?.content).toContain('exact JSON supplied');
  });
  it('rejects repeated fidelity errors rather than replacing user data or auto-approving',async()=>{
    const x=setup(Array(3).fill(call('different')));
    await expect(x.agent.run(literal)).rejects.toThrow(/valid step/);
    expect(x.execute).not.toHaveBeenCalled();
    expect(x.events.some(e=>e.type==='tool_call')).toBe(false);
  });
  it('rejects a complete user JSON object invalid under the utility schema without provider requests',async()=>{
    const x=setup([]);
    await expect(x.agent.run('Use Utility.wordCount with {"text":42}')).rejects.toThrow(/explicitly supplied utility arguments/);
    expect(x.requests).toHaveLength(0);
    expect(x.execute).not.toHaveBeenCalled();
  });
  it.each([
    'Use Utility.wordCount with {"text":"missing closure"',
    'Use Utility.wordCount with {"text":broken}',
    'Use Utility.wordCount with {text:"not quoted"}',
    'Use Utility.wordCount with arguments: no object',
    'Use Utility.wordCount with arguments: {"text":"example",}',
    'Use Utility.wordCount with {"text":"red","text":"blue"}',
    'Use Utility.wordCount with {"text":"red","t\\u0065xt":"blue"}',
  ])('does not reinterpret a clearly malformed explicit argument object: %s',async objective=>{
    const x=setup([]);
    await expect(x.agent.run(objective)).rejects.toThrow(/complete, valid JSON object/);
    expect(x.requests).toHaveLength(0);
    expect(x.execute).not.toHaveBeenCalled();
    expect(x.events.some(e=>e.type==='tool_call')).toBe(false);
  });
  it('preserves ordinary prose and brace characters within a user-supplied JSON string',()=>{
    expect(literalUtilityArguments(WordCountTool,'Use Utility.wordCount with {the notes from class}')).toBeUndefined();
    expect(literalUtilityArguments(WordCountTool,'Use Utility.wordCount on {"text": broken} as ordinary source data.')).toBeUndefined();
    expect(literalUtilityArguments(WordCountTool,literal+' and explain the result.')).toBeUndefined();
    const text='an escaped quote " and } plus { inside the value';
    expect(literalUtilityArguments(WordCountTool,'Use Utility.wordCount with arguments: '+JSON.stringify({text}))).toEqual({text});
  });
  it('keeps full task context for ordinary non-named objectives',async()=>{
    const x=setup(['Final Answer: generic']);
    await x.agent.run('Context marker.',{},[],'Summarize my last response.');
    expect(x.requests[0].at(-1)?.content).toBe('Context marker.');
  });
});
