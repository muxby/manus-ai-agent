import { describe, expect, it, vi } from 'vitest';
import { Agent } from '../../src/agent-core/agent';
import { ToolRegistry } from '../../src/tools/registry';
import { agentConfigService } from '../../src/agent-core/AgentConfigService';
import type { AgentEvent, Message, ToolResult } from '../../src/agent-core/types';

const a=(tool:string,text='synthetic')=>'Action: '+tool+'\nAction Input: '+JSON.stringify({text});
const wc=a('Utility.wordCount'), slug=a('Utility.slugify'), unknown=a('Unknown.tool');
const f='Final Answer: finished successfully.';
const fail:ToolResult={success:false,error:'Synthetic exercise failed',output:null,duration_ms:0};
const ok:ToolResult={success:true,output:1,duration_ms:0};

function setup(replies:string[], results:ToolResult[] = []) {
  const registry = new ToolRegistry();
  const execute = vi.spyOn(registry,'execute').mockImplementation(async()=>results.shift() || ok);
  const prompts:Message[][] = [], events:AgentEvent[] = [];
  const agent = new Agent({async *chat(messages:Message[]) {
    prompts.push(messages); yield {type:'text',text:replies.shift() || ''};
  }},registry,null,e=>events.push(e));
  return {agent,execute,prompts,events};
}

describe('tool progress controls',()=>{
  it('rejects unavailable names before results, consent or dispatch and caps repair requests', async()=>{
    const x=setup([unknown, a('Workspace.readText'),unknown,wc]);
    await expect(x.agent.run('Analyze this.')).rejects.toThrow(/valid step/);
    expect(x.prompts).toHaveLength(3);
    expect(x.prompts[0][0].content).not.toContain('Workspace.readText');
    expect(x.execute).not.toHaveBeenCalled();
    expect(x.events.some(e=>['tool_call','tool_result','final_answer'].includes(e.type))).toBe(false);
  });
  it('repairs schema-invalid arguments before any proposal is visible or reaches permission; does not echo rejected input', async()=>{
    const bad='Action: Utility.wordCount\nAction Input: {"contents":"NEVER_ECHO_SYNTHETIC_MARKER"}';
    const x=setup([bad,wc,'1']);
    await x.agent.run('Use Utility.wordCount on a sample.');
    expect(x.execute).toHaveBeenCalledTimes(1);
    expect(x.events.filter(e=>e.type==='tool_call')).toHaveLength(1);
    expect(x.prompts[1].at(-1)?.content).toContain('Invalid input for Utility.wordCount');
    expect(JSON.stringify([x.prompts,x.events])).not.toContain('NEVER_ECHO_SYNTHETIC_MARKER');
  });
  it('offers only the explicitly requested available first tool until it succeeds, then allows the next legitimate step',async()=>{
    const x=setup([slug,wc,slug,f]);
    await x.agent.run('UI context contains a different tool name.',{},[],'Please use Utility.wordCount on the sample, then slugify it.');
    expect(x.prompts[0][0].content).toContain('Utility.wordCount');
    expect(x.prompts[0][0].content).not.toContain('Utility.slugify');
    expect(x.prompts[1][0].content).not.toContain('Utility.slugify');
    expect(x.prompts[2][0].content).toContain('Utility.slugify');
    expect(x.execute.mock.calls.map(c=>c[0])).toEqual(['Utility.wordCount','Utility.slugify']);
    expect(x.events.filter(e=>e.type==='final_answer')).toHaveLength(1);
  });
  it('does not infer a tool directive from quoted text, UI context, or an unknown name',async()=>{
    for (const objective of ['Explain "Use Utility.wordCount on this".','"Use Utility.wordCount on this"','Use Unknown.name to compare ideas.']) {
      const x=setup([f]);
      await x.agent.run('Use Utility.wordCount on synthetic data.',{},[],objective);
      expect(x.prompts[0][0].content).toContain('Utility.slugify');
      expect(x.execute).not.toHaveBeenCalled();
    }
  });
  it('does not publish a guessed result when the model never performed the explicitly requested tool',async()=>{
    for (const x of [setup([f]),setup([wc,f],[fail])]) {
      await expect(x.agent.run('Use Utility.wordCount on this text.')).rejects.toThrow(/No result was verified/);
      expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
    }
  });
  it('ends after three consecutive failures, including distinct tools/inputs, with no fake final',async()=>{
    const x=setup([wc,slug,a('Utility.wordCount','other'),f],[fail,fail,fail]);
    await expect(x.agent.run('Do two transforms.')).rejects.toThrow(/three tool attempts failed/);
    expect(x.prompts).toHaveLength(3);
    expect(x.events.filter(e=>e.type==='tool_result')).toHaveLength(3);
    expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
  });
  it('independent successful progress resets consecutive failures',async()=>{
    const x=setup([wc,wc,slug,wc,wc,slug,f],[fail,fail,ok,fail,fail,ok]);
    await expect(x.agent.run('Do multiple transforms.')).resolves.toBe('finished successfully.');
    expect(x.execute).toHaveBeenCalledTimes(6);
  });
  it('iteration exhaustion is an error, never a raw observation dump masquerading as a final',async()=>{
    agentConfigService.setSessionOverride('short',{maxIterations:1});
    try {
      const x=setup([wc],[{...ok,output:'SYNTHETIC_SENSITIVE_MARKER'}]);
      await expect(x.agent.run('Count.',{sessionId:'short'})).rejects.toThrow(/^The agent reached its step limit without completing the task\. No final answer was produced\.$/);
      expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
    } finally {agentConfigService.clearSessionOverride('short');}
  });
});
