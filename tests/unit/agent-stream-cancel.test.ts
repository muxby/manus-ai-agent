import { describe, expect, it, vi } from 'vitest';
import { Agent } from '../../src/agent-core/agent';
import { createRunProvider } from '../../src/agent-core/os/runProvider';
import type { ModelProvider } from '../../src/agent-core/os';
import type { AgentEvent } from '../../src/agent-core/types';
import { ToolRegistry } from '../../src/tools/registry';

function latch() {
  let open!: () => void;
  const promise = new Promise<void>(resolve => {open = resolve;});
  return { open, promise };
}

describe('cancelling an agent that also has an external run owner', () => {
  for (const stop of ['agent', 'owner'] as const) {
    for (const stage of ['before-text','after-text'] as const) {
      it(`${stop} interrupts an outstanding provider read ${stage} without fallback, late tool, or final`, async () => {
        const owner = new AbortController();
        const started = latch();
        let requestSignal!: AbortSignal;
        const primary: ModelProvider = {
          async *chat(_messages, options) {
            requestSignal = options!.signal!;
            if (stage === 'after-text') yield {type:'text', text:'Thought: partial'};
            started.open();
            await new Promise<void>((_,reject) => {
              requestSignal.addEventListener('abort', () => reject(requestSignal.reason), {once:true});
            });
          },
        };
        const fallback = vi.fn(() => primary);
        const onFailure = vi.fn(async () => {});
        const wrapper = createRunProvider([{label:'primary',create:()=>primary},{label:'backup',create:fallback}],
          owner.signal,async()=>{},onFailure);
        const registry = new ToolRegistry();
        const execute = vi.spyOn(registry,'execute');
        const events: AgentEvent[] = [];
        const agent = new Agent(wrapper,registry,null,e=>events.push(e));
        const settled = expect(agent.run('Synthetic cancellation check.',{signal:owner.signal}))
          .rejects.toMatchObject({name:'AbortError'});
        await started.promise;
        expect(requestSignal.aborted).toBe(false);
        if (stop === 'agent') agent.abort();
        else owner.abort();
        await settled;
        expect(requestSignal.aborted).toBe(true);
        expect(owner.signal.aborted).toBe(stop === 'owner');
        expect(onFailure).not.toHaveBeenCalled();
        expect(fallback).not.toHaveBeenCalled();
        expect(execute).not.toHaveBeenCalled();
        expect(events.some(e=>e.type==='tool_result' || e.type==='final_answer')).toBe(false);
      });
    }

    it(`${stop} cancels the exact pending tool scope and discards a stale returned result`, async () => {
      const owner = new AbortController();
      const started = latch(), release = latch();
      const provider: ModelProvider = {async *chat() {
        yield {type:'text',text:'Action: Utility.wordCount\nAction Input: {"text":"synthetic"}'};
      }};
      const registry = new ToolRegistry();
      let toolSignal!: AbortSignal;
      vi.spyOn(registry,'execute').mockImplementation(async (_name,_input,context) => {
        toolSignal = context.signal!;
        started.open(); await release.promise;
        return {success:true,output:'a late result',duration_ms:0};
      });
      const events: AgentEvent[] = [];
      const agent = new Agent(provider,registry,null,e=>events.push(e));
      const settled = expect(agent.run('Synthetic tool.',{signal:owner.signal})).rejects.toMatchObject({name:'AbortError'});
      await started.promise;
      expect(agent.ownsActiveSignal(toolSignal)).toBe(true);
      expect(agent.ownsActiveSignal(new AbortController().signal)).toBe(false);
      if (stop === 'agent') agent.abort();
      else owner.abort();
      expect(toolSignal.aborted).toBe(true);
      expect(agent.ownsActiveSignal(toolSignal)).toBe(false);
      release.open(); await settled;
      expect(events.some(e=>e.type==='tool_result' || e.type==='final_answer')).toBe(false);
    });
  }
});
