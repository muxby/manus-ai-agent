import { describe, expect, it } from 'vitest';
import { VoiceRequestOwner } from '../../src/agent-core/voice/requestOwner';

describe('explicit local voice request owner (inert promises only)',()=>{
  it('allows a single active request and clears exactly its own completion',()=>{
    const owner=new VoiceRequestOwner(), ticket=owner.begin()!;
    expect(owner.pending).toBe(true);
    expect(owner.begin()).toBeUndefined();
    expect(owner.owns(ticket)).toBe(true);
    expect(owner.finish(ticket)).toBe(true);
    expect(owner.pending).toBe(false);
    expect(owner.owns(ticket)).toBe(false);
    expect(ticket.controller.signal.aborted).toBe(false);
  });

  it('cancel invalidates before abort and prevents late success/finally after retry',()=>{
    const owner=new VoiceRequestOwner(), old=owner.begin()!;
    const oldEpoch=owner.generation;
    old.controller.signal.addEventListener('abort',()=>{
      expect(owner.owns(old)).toBe(false);
      expect(owner.generation).not.toBe(oldEpoch);
      expect(owner.pending).toBe(false);
    },{once:true});
    owner.invalidate();
    expect(old.controller.signal.aborted).toBe(true);
    const retry=owner.begin()!;
    expect(owner.owns(old)).toBe(false);
    expect(owner.finish(old)).toBe(false);
    expect(owner.owns(retry)).toBe(true);
    expect(retry.controller.signal.aborted).toBe(false);
  });

  it('microphone/session invalidation retires an earlier epoch even without a pending request',()=>{
    const owner=new VoiceRequestOwner();
    const old=owner.generation;
    owner.invalidate();
    expect(owner.generation).not.toBe(old);
    expect(owner.pending).toBe(false);
    const fresh=owner.begin()!;
    expect(fresh.generation).toBe(owner.generation);
    owner.invalidate();
    expect(fresh.controller.signal.aborted).toBe(true);
  });
});
