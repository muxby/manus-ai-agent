import { describe, expect, it, vi } from 'vitest';
import { createRunProvider } from '../../src/agent-core/os/runProvider';
import type { ModelProvider } from '../../src/agent-core/os';

const collect=async(provider:ModelProvider)=>{const result=[];for await(const chunk of provider.chat([{role:'user',content:'approved local text'}]))result.push(chunk);return result;};
const fixed='Session recall or request scope changed before model dispatch.';
function endpoint(){const chat=vi.fn(async function*(){yield {type:'text' as const,text:'answer'};});return {chat};}

describe('owned pre-dispatch data scope checks',()=>{
  it('does not contact any recipient or fall back after a pre-send revocation during async preparation',async()=>{
    const local=endpoint(),backup=endpoint(),attempt=vi.fn(async()=>{}),failure=vi.fn(async()=>{});let revoked=false;
    const provider=createRunProvider([{label:'local',create:()=>local,prepare:async()=>{revoked=true;}},{label:'backup',create:()=>backup}],
      new AbortController().signal,attempt,failure,()=>{},undefined,()=>{if(revoked)throw Error('opaque private reason');});
    await expect(collect(provider)).rejects.toThrow(fixed);
    await expect(collect(provider)).rejects.toThrow(fixed);
    expect(local.chat).not.toHaveBeenCalled();expect(backup.chat).not.toHaveBeenCalled();
    expect(attempt.mock.calls).toHaveLength(1);expect(failure).not.toHaveBeenCalled();
  });
  it('checks a pinned recipient again before each new model call and never retries after refusal',async()=>{
    const local=endpoint(),backup=endpoint(),failure=vi.fn(async()=>{});let allowed=true;
    const guard=vi.fn((index:number)=>{expect(index).toBe(0);if(!allowed)throw Error('stale scope');});
    const provider=createRunProvider([{label:'local',create:()=>local},{label:'backup',create:()=>backup}],new AbortController().signal,
      async()=>{},failure,()=>{},undefined,guard);
    expect(await collect(provider)).toEqual([{type:'text',text:'answer'}]);allowed=false;
    await expect(collect(provider)).rejects.toThrow(fixed);allowed=true;
    await expect(collect(provider)).rejects.toThrow(fixed);
    expect(guard).toHaveBeenCalledTimes(2);expect(local.chat).toHaveBeenCalledTimes(1);expect(backup.chat).not.toHaveBeenCalled();expect(failure).not.toHaveBeenCalled();
  });
});
