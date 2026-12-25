import { describe, expect, it, vi } from 'vitest';
import { Agent } from '../../src/agent-core/agent';
import type { AgentEvent, StreamChunk } from '../../src/agent-core/types';
import type { ToolResult } from '../../src/tools/types';
import { ToolRegistry } from '../../src/tools/registry';
import { permissionManager,type PermissionRequest,type PermissionResponse } from '../../src/agent-core/security/permissions';
import { auditService } from '../../src/agent-core/security/audit';
import { WordCountTool } from '../../src/tools/utilities';

const proposal = 'Action: Utility.wordCount\nAction Input: {"text":"red paper"}';
const denial = 'Permission not granted for Utility.wordCount. The tool did not run, and the task was stopped.';

function setup(result: ToolResult) {
  const replies = [proposal, 'Final Answer: 11 words.'];
  const provider = {
    chat: vi.fn(async function* (): AsyncGenerator<StreamChunk> {
      yield { type: 'text', text: replies.shift() };
    }),
  };
  const registry = new ToolRegistry();
  const execute = vi.spyOn(registry, 'execute').mockResolvedValue(result);
  const events: AgentEvent[] = [];
  const agent = new Agent(provider, registry, null, event => { events.push(event); });
  return {agent, provider, events, execute};
}

describe('agent permission refusal', () => {
  it('stops before another model request and emits a deterministic terminal error', async () => {
    const {agent, provider, events, execute} = setup({
      success: false, output: null, error: 'Permission denied for Utility.wordCount',
      errorCode: 'permission_denied', duration_ms: 0,
    });
    expect(await agent.run('Count the words.')).toBe(denial);
    expect(provider.chat).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(events).toContainEqual(expect.objectContaining({type:'tool_result',success:false}));
    expect(events.at(-1)).toEqual(expect.objectContaining({type:'error',code:'permission_denied',message:denial}));
    expect(events.some(event => event.type === 'final_answer' || event.type === 'self_correction')).toBe(false);
  });

  it.each(['always','session'] as const)('an actual exact-once callback with malformed %s scope stops the agent without executing, guessing or another model call',async scope=>{
    const registry=new ToolRegistry(),execute=vi.spyOn(WordCountTool,'execute');
    const audit=vi.spyOn(auditService,'writeLog').mockResolvedValue(undefined);
    const provider={chat:vi.fn(async function*():AsyncGenerator<StreamChunk>{
      yield {type:'text',text:proposal};
    })};
    const events:AgentEvent[]=[],agent=new Agent(provider,registry,null,event=>events.push(event));
    const handler=vi.fn((req:PermissionRequest,respond:(r:PermissionResponse)=>void)=>{
      expect(req.onceOnly).toBe(true);respond({granted:true,scope});
    });
    permissionManager.on('request',handler);
    try{
      expect(await agent.run('Count the words.')).toBe(denial);
      expect(handler).toHaveBeenCalledOnce();expect(execute).not.toHaveBeenCalled();
      expect(provider.chat).toHaveBeenCalledOnce();
      expect(events.at(-1)).toEqual(expect.objectContaining({type:'error',code:'permission_denied',message:denial}));
      expect(events.some(event=>event.type==='final_answer'||event.type==='self_correction')).toBe(false);
      expect(JSON.stringify(audit.mock.calls)).not.toContain('red paper');
    }finally{permissionManager.off('request',handler);execute.mockRestore();audit.mockRestore();}
  });

  it('keeps normal analysis available for a non-permission failure, even if the error text matches', async () => {
    const {agent,provider,events} = setup({
      success: false, output: null, error: 'Permission denied for Utility.wordCount', duration_ms: 0,
    });
    await agent.run('Count the words.');
    expect(provider.chat).toHaveBeenCalledTimes(2);
    expect(events.some(event => event.type === 'error')).toBe(false);
    expect(events.at(-1)).toEqual(expect.objectContaining({type:'final_answer'}));
  });
});
