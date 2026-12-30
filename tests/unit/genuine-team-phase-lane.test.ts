import {afterEach,describe,it,expect,vi} from 'vitest';
import {createHeldPhaseLane} from '../../src/agent-core/genuineTeamPhaseLane';
afterEach(()=>vi.useRealTimers());
describe('bounded renderer scheduling seat, no effect authority',()=>{
  it('waits FIFO for exact release, has at most one waiter and ignores stale release',async()=>{
    const q=createHeldPhaseLane(),r=new AbortController(),a=new AbortController(),b=new AbortController(),c=new AbortController();
    const time=performance.now()+1000,end=vi.fn(),yes=()=>true;
    const first=await q.enter(r.signal,a.signal,time,yes,end);expect(first).toBeTypeOf('function');
    const second=q.enter(r.signal,b.signal,time,yes,end);
    expect(await q.enter(r.signal,c.signal,time,yes,end)).toBeNull();first!();
    const release=await second;expect(release).toBeTypeOf('function');first!();expect(q.occupied()).toBe(true);
    release!();expect(q.occupied()).toBe(false);expect(end).not.toHaveBeenCalled();
  });
  it('a waiting child can cancel without freeing its sibling’s acquired seat',async()=>{
    const q=createHeldPhaseLane(),r=new AbortController(),b=new AbortController(),end=vi.fn();
    const first=await q.enter(r.signal,new AbortController().signal,performance.now()+2000,()=>true,end);
    const second=q.enter(r.signal,b.signal,performance.now()+2000,()=>true,end);b.abort();expect(await second).toBeNull();
    expect(q.occupied()).toBe(true);first!();expect(q.occupied()).toBe(false);expect(end).not.toHaveBeenCalled();
  });
  it('a queued deadline expires without admission or resetting its budget when a holder later returns',async()=>{
    vi.useFakeTimers();const q=createHeldPhaseLane(),r=new AbortController(),end=vi.fn();
    const first=await q.enter(r.signal,new AbortController().signal,performance.now()+500,()=>true,end);
    const next=q.enter(r.signal,new AbortController().signal,performance.now()+30,()=>true,end);
    await vi.advanceTimersByTimeAsync(31);expect(await next).toBeNull();expect(end).toHaveBeenCalledTimes(1);
    expect(q.occupied()).toBe(true);first!();expect(q.occupied()).toBe(false);
  });
  it('revalidates ownership at actual dequeue and cannot be held open by a throwing recheck',async()=>{
    const q=createHeldPhaseLane(),root=new AbortController(),end=vi.fn();
    const first=await q.enter(root.signal,new AbortController().signal,performance.now()+1000,()=>true,end);
    let valid=true;const second=q.enter(root.signal,new AbortController().signal,performance.now()+1000,()=>{if(!valid)throw Error('retired');return true;},end);
    valid=false;first!();expect(await second).toBeNull();expect(q.occupied()).toBe(false);
  });
});
