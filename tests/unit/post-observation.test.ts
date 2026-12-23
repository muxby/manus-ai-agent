import { describe, expect, it, vi } from 'vitest';
import { Agent } from '../../src/agent-core/agent';
import { ToolRegistry } from '../../src/tools/registry';
import type { AgentEvent } from '../../src/agent-core/types';
import type { ToolResult } from '../../src/tools/types';
import { pureCallKey } from '../../src/agent-core/pureObservation';
import { TextTruncateTool, WordCountTool } from '../../src/tools/utilities';

const call=(name:string,input:Record<string,unknown>)=>'Action: '+name+'\nAction Input: '+JSON.stringify(input);
const count=(text:string)=>call('Utility.wordCount',{text});
const final='Final Answer: Done, three words.';
const ok:ToolResult={success:true,output:3,duration_ms:1};
function setup(replies:string[], results:ToolResult[]=[ok]) {
  const prompts: Array<Array<{role:string;content:string}>>=[];
  const registry=new ToolRegistry();
  const exec=vi.spyOn(registry,'execute').mockImplementation(async()=>results.shift()??ok);
  const events:AgentEvent[]=[];
  const a=new Agent({async *chat(messages:any[]) {
    prompts.push(messages); yield {type:'text',text:replies.shift()??''};
  }},registry,null,e=>events.push(e));
  return {a,exec,events,prompts};
}
describe('continue from actual tool observations',()=>{
  it('suppresses an immediate exact duplicate but still requires a fresh model answer',async()=>{
    const x=setup([count('one two three'),count('one two three'),final]);
    expect(await x.a.run('Count these words.')).toBe('Done, three words.');
    expect(x.exec).toHaveBeenCalledTimes(1);
    expect(x.events.filter(e=>e.type==='tool_call')).toHaveLength(1);
    expect(x.events.filter(e=>e.type==='tool_result')).toHaveLength(1);
    expect(x.prompts[0][0].content).not.toContain('The latest tool succeeded.');
    expect(x.prompts[1][0].content).toContain('The latest tool succeeded.');
    expect(x.prompts[2][0].content).toContain('The repeat did not run.');
    expect(x.prompts[2].at(-1)?.content).toBe('Observation: 3');
  });
  it('rejects a persistent loop without faking a final or re-running an action',async()=>{
    const x=setup(Array(3).fill(count('abc')));
    await expect(x.a.run('Count.')).rejects.toThrow(/duplicate action was not run/);
    expect(x.exec).toHaveBeenCalledTimes(1);
    expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
  });
  it('still submits different inputs, tools and tasks to the ordinary registry permission path',async()=>{
    const denied:ToolResult={success:false,output:null,error:'Denied',errorCode:'permission_denied',duration_ms:0};
    const x=setup([count('red blue'),count('red  blue'),final],[ok,denied]);
    expect(await x.a.run('Count both inputs.')).toMatch(/did not run/);
    expect(x.exec).toHaveBeenCalledTimes(2);expect(x.prompts).toHaveLength(2);
    const y=setup([count('a'),call('Utility.slugify',{text:'a'}),final,count('a'),final]);
    await y.a.run('Do two transforms.');await y.a.run('A new task.');
    expect(y.exec).toHaveBeenCalledTimes(3);
  });
  it('never suppresses non-pure calls or retries following real failure',async()=>{
    const id=call('Utility.generateRandomInt',{});
    const x=setup([id,id,final]);await x.a.run('Create two values.');
    expect(x.exec).toHaveBeenCalledTimes(2);
    const y=setup([count('a'),count('a'),final],[{success:false,output:null,error:'Unavailable',duration_ms:0},ok]);
    await y.a.run('Count.');expect(y.exec).toHaveBeenCalledTimes(2);
  });
  it('only keys allowlisted built-in identities plus exact scalar JSON, with key order ignored',()=>{
    expect(pureCallKey(TextTruncateTool,{text:'ab',maxLength:1})).toBe(pureCallKey(TextTruncateTool,{maxLength:1,text:'ab'}));
    expect(pureCallKey(WordCountTool,{text:'3'})).not.toBe(pureCallKey(WordCountTool,{text:3}));
    expect(pureCallKey({...WordCountTool},{text:'a'})).toBeUndefined();
    expect(pureCallKey(WordCountTool,{text:{x:1}})).toBeUndefined();
    expect(pureCallKey(WordCountTool,{text:-0})).toBeUndefined();
  });
});
