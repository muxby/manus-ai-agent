import { describe, it, expect, vi } from 'vitest';
import { Agent } from '../../src/agent-core/agent';
import type { ModelProvider, ChatOptions } from '../../src/agent-core/os';
import type { AgentEvent, Message } from '../../src/agent-core/types';
import { ToolRegistry } from '../../src/tools/registry';
import { GenerateRandomFloatTool, WordCountTool } from '../../src/tools/utilities';
import { utilityReport } from '../../src/agent-core/utilityReport';
import { scalarSchema } from '../../src/agent-core/scalarAnswer';

const count = 'Action: Utility.wordCount\nAction Input: {"text":"paper crane"}';
const next = 'Action: Utility.slugify\nAction Input: {"text":"red crane"}';
const objective = 'Use Utility.wordCount on this text: paper crane.';
const final='Final Answer: completed second task.';
function setup(replies:string[], outputs:unknown[]=[2]) {
  const registry = new ToolRegistry();
  const execute = vi.spyOn(registry,'execute').mockImplementation(async()=>({success:true,output:outputs.shift(),duration_ms:0}));
  const messages:Message[][]=[], options:(ChatOptions|undefined)[]=[];
  const provider:ModelProvider = {async *chat(m,o) {messages.push(m);options.push(o);yield {type:'text',text:replies.shift()};}};
  const events:AgentEvent[]=[];
  return {agent:new Agent(provider,registry,null,e=>events.push(e)),options,messages,events,execute};
}
describe('report a real primitive result or continue doing work',()=>{
  it.each([0,12,137,-4,0.125,true,false])('requires actual model response for %s, with no answer hint in the grammar',async value=>{
    const x=setup([count,String(value)],[value]);
    await expect(x.agent.run(objective)).resolves.toBe(String(value));
    expect(x.execute).toHaveBeenCalledTimes(1);
    expect(x.options[0]?.scalar).toBeUndefined();
    const type=typeof value==='boolean'?'boolean': Number.isInteger(value)?'integer':'number';
    expect(scalarSchema(x.options[1]?.scalar)).toEqual({anyOf:[{type},{type:'null'}]});
    expect(x.messages[1][0].content).not.toContain('Utility.slugify');
    expect(x.messages[1].at(-1)?.content.endsWith('Observation: '+String(value))).toBe(true);
    expect(x.events.filter(e=>e.type==='final_answer')).toHaveLength(1);
  });
  it('repairs from the observed value once, not the rejected text, without calling the tool again',async()=>{
    const x=setup([count,'98765','2']);
    expect(await x.agent.run(objective)).toBe('2');
    expect(JSON.stringify([x.messages,x.events])).not.toContain('98765');
    expect(x.execute).toHaveBeenCalledTimes(1);
  });
  it.each([['9','9'],['2 but maybe not','2.00000000000000001'],['{}',next]])('does not invent a final, grant an action or accept wrong/conflicting values',async(raw1,raw2)=>{
    const x=setup([count,raw1,raw2]);
    await expect(x.agent.run(objective)).rejects.toThrow(/did not accurately report/);
    expect(x.execute).toHaveBeenCalledTimes(1);
    expect(x.options).toHaveLength(3);
    expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
  });
  it('null restores normal reasoning and allows a different proposed action with the ordinary registry path',async()=>{
    const x=setup([count,'null','null',next,final],[2,'red-crane']);
    expect(await x.agent.run(objective)).toBe('completed second task.');
    expect(x.options.map(o=>o?.scalar)).toEqual([undefined,'integer','integer',undefined,undefined]);
    expect(x.execute.mock.calls.map(c=>c[0])).toEqual(['Utility.wordCount','Utility.slugify']);
    expect(x.messages[3].at(-1)?.content).toBe('Observation: 2');
  });
  it('confirms a premature continuation once without replaying the tool',async()=>{
    const x=setup([count,'null','2']);
    expect(await x.agent.run(objective)).toBe('2');
    expect(x.options.map(o=>o?.scalar)).toEqual([undefined,'integer','integer']);
    expect(x.messages[2][0].content).toContain('If a substantive part of the user objective is still unfinished');
    expect(x.messages[2][0].content).toContain('confirm with null');
    expect(x.execute).toHaveBeenCalledTimes(1);
  });
  it('does not turn a null followed by a malformed report into a final answer',async()=>{
    const x=setup([count,'null','wrong']);
    await expect(x.agent.run(objective)).rejects.toThrow(/did not accurately report/);
    expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
    expect(x.execute).toHaveBeenCalledTimes(1);
  });
  it('does not shortcut explicit additional work or custom formatting',()=>{
    for (const tail of ['Then square it.','Explain the result.','Compare to last time.','Return it as a table.',
      'Reply in French.','Which is longer?','Give the count and show your reasoning.','Format it as hexadecimal.'])
      expect(utilityReport(WordCountTool,12,objective+' '+tail)).toBeUndefined();
  });
  it('ignores dynamic look-alikes, structured/string/non-finite outputs and unsafe integers',()=>{
    for (const v of ['4',null,{},Infinity,NaN,2**54]) expect(utilityReport(WordCountTool,v,objective)).toBeUndefined();
    expect(utilityReport({...WordCountTool},2,objective)).toBeUndefined();
    expect(utilityReport(GenerateRandomFloatTool,-0.5,'Use Utility.generateRandomFloat with bounds.')).toBeDefined();
  });
});

describe('explicitly closed single-action grounded primitive report',()=>{
  const protocol='Use exactly one Action and JSON Action Input first. Wait for the actual tool observation before the Final Answer.';
  const closed=objective+' '+protocol;
  it('returns only a genuine exact model report of the actual primitive result under a generic non-null grammar',async()=>{
    expect(utilityReport(WordCountTool,37,closed)?.closed).toBe(true);
    const x=setup([count,'37'],[37]);
    expect(await x.agent.run(closed)).toBe('37');
    expect(x.execute).toHaveBeenCalledTimes(1);
    expect(x.options[1]).toMatchObject({scalar:'integer',strictScalar:true});
    expect(scalarSchema(x.options[1]?.scalar,x.options[1]?.strictScalar)).toEqual({type:'integer'});
    expect(JSON.stringify(x.messages[1][0])).not.toContain('37');
    expect(x.messages[1].at(-1)?.content).toBe('Successful tool: Utility.wordCount\nObservation: 37');
    expect(x.events.filter(e=>e.type==='final_answer')).toEqual([expect.objectContaining({content:'37'})]);
  });
  it('recognizes protocol intent generically, and leaves extra task/format instructions conservative',()=>{
    const alternate=objective+' Perform only one tool call. Wait for the real result before the final answer.';
    expect(utilityReport(WordCountTool,2,alternate)?.closed).toBe(true);
    expect(utilityReport(WordCountTool,2,objective)?.closed).toBeUndefined();
    expect(utilityReport(WordCountTool,2,closed+' Then compute another value.')).toBeUndefined();
    expect(utilityReport(WordCountTool,2,closed+' Return it as a table.')).toBeUndefined();
    expect(utilityReport(WordCountTool,2,objective+' "'+protocol+'"')?.closed).toBeUndefined();
  });
  it('repairs an unexpected null once and does not restore general tool reasoning for the closed contract',async()=>{
    const x=setup([count,'null','2']);
    expect(await x.agent.run(closed)).toBe('2');
    expect(x.execute).toHaveBeenCalledTimes(1);
    expect(x.options.slice(1).every(o=>o?.strictScalar===true)).toBe(true);
    expect(x.messages).toHaveLength(3);
  });
  it.each([['null','null'],['9','9'],['2 words and other text','Action: Utility.slugify']])
  ('fails closed on repeated nonmatching model replies without synthesizing the actual count or seeking another permission %#',async(first,second)=>{
    const x=setup([count,first,second]);
    await expect(x.agent.run(closed)).rejects.toThrow(/did not accurately report/);
    expect(x.execute).toHaveBeenCalledTimes(1);
    expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
  });
});
