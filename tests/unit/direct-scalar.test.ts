import { describe, expect, it, vi } from 'vitest';
import { Agent } from '../../src/agent-core/agent';
import { directArithmeticScalar } from '../../src/agent-core/directScalar';
import { scalarSchema } from '../../src/agent-core/scalarAnswer';
import type { ChatOptions, ModelProvider } from '../../src/agent-core/os';
import type { AgentEvent, Message } from '../../src/agent-core/types';
import { ToolRegistry } from '../../src/tools/registry';

const question='What is two plus three? Answer with only the number.';
function setup(replies:string[]) {
  const registry=new ToolRegistry();
  const execute=vi.spyOn(registry,'execute').mockImplementation(async()=>{throw Error('Tool must not execute');});
  const requests:Message[][]=[],options:(ChatOptions|undefined)[]=[],events:AgentEvent[]=[];
  const provider:ModelProvider={async *chat(messages,config){requests.push(messages);options.push(config);yield {type:'text',text:replies.shift()};}};
  return {agent:new Agent(provider,registry,null,event=>events.push(event)),execute,requests,options,events};
}
describe('normal-agent direct arithmetic with an explicit numeric-only answer',()=>{
  it.each([
    [question,'number'],
    ['Compute 19 - 3. Reply only with an integer.','integer'],
    ['What is fifty-six plus 1.5? Answer with only a number.','number'],
    ['Calculate -3*2. Return only the number.','number'],
    ['What\'s twelve divided by four? Respond with only the number.','number'],
  ])('classifies a completely self-contained question %#', (objective,type)=>{
    expect(directArithmeticScalar(objective)).toBe(type);
  });
  it.each([
    'Count the words in the attached file. Answer with only the number.',
    'What is the current population? Answer with only the number.',
    'What is two plus three? Use a tool first. Answer with only the number.',
    'What is two plus three? Then inspect the workspace. Answer with only the number.',
    'What is two plus three? Answer with only the number. Then open the file.',
    'Use Utility.wordCount on this text: two plus three. Answer with only the number.',
    'Explain "What is two plus three? Answer with only the number."',
    'What is two plus three? Explain the reasoning.',
    'What is two plus three? Answer with only the number of records in the file.',
    'What is three one plus two? Answer with only the number.',
    'What is two plusthree? Answer with only the number.',
  ])('does not silently downgrade a mixed, retrieval, quoted or unqualified objective %#',objective=>{
    expect(directArithmeticScalar(objective)).toBeUndefined();
  });
  it('uses a real model-authored numeric result without tool schema, computation or permission',async()=>{
    const x=setup(['5']);
    expect(await x.agent.run('App boilerplate and unrelated previous context.',{},[],question)).toBe('5');
    expect(x.requests).toHaveLength(1);expect(x.requests[0].at(-1)?.content).toBe(question);
    expect(x.requests[0][0].content).not.toContain('Utility.');
    expect(JSON.stringify(x.requests[0])).not.toContain('App boilerplate');
    expect(scalarSchema(x.options[0]?.scalar,x.options[0]?.strictScalar)).toEqual({type:'number'});
    expect(x.execute).not.toHaveBeenCalled();
    expect(x.events.filter(e=>e.type==='final_answer')).toHaveLength(1);
    expect(x.events).not.toContainEqual(expect.objectContaining({type:'tool_call'}));
  });
  it('rejects an unrequested tool proposal before any permission, repairs once and never echoes the rejected text',async()=>{
    const proposal='Action: Utility.wordCount\nAction Input: {"text":"not requested"}';
    const x=setup([proposal,'5']);
    expect(await x.agent.run(question)).toBe('5');
    expect(x.execute).not.toHaveBeenCalled();expect(x.requests).toHaveLength(2);
    expect(JSON.stringify(x.requests[1])).not.toContain('not requested');
    expect(x.events.filter(e=>e.type==='self_correction')).toHaveLength(1);
    expect(x.events.filter(e=>e.type==='tool_call')).toHaveLength(0);
  });
  it.each([['null','invalid'],['Action: Utility.wordCount','Action: Utility.wordCount'],['1e999','not a number']])
  ('stops after a bounded pair of invalid generated replies, with no final or executed tool %#',async(first,second)=>{
    const x=setup([first,second]);
    await expect(x.agent.run(question)).rejects.toThrow('No tool was run');
    expect(x.requests).toHaveLength(2);expect(x.execute).not.toHaveBeenCalled();
    expect(x.events.some(e=>e.type==='final_answer'||e.type==='tool_call')).toBe(false);
  });
  it('does not calculate or substitute its own numeric answer',async()=>{
    const x=setup(['3.25']);
    expect(await x.agent.run('Calculate 9 / 3. Answer with only the number.')).toBe('3.25');
    // The numeric protocol checks format; it is not a truth claim or arithmetic oracle.
    expect(x.events.filter(e=>e.type==='final_answer')).toEqual([expect.objectContaining({content:'3.25'})]);
  });
});
