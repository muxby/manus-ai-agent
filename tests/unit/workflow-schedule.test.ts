import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {digestPresetDiagram,enableReviewSchedule,loadReviewSchedules,MAX_REVIEW_DELAY_MS,reviewScheduleState,
  revokeReviewSchedule,WORKFLOW_SCHEDULE_KEY,WORKFLOW_SCHEDULE_LOCK,reminderMutationAvailable,type ReviewSchedule} from '../../src/agent-core/workflows/workflowSchedule';
const now=Date.parse('2026-12-31T03:00:00Z');
const context={current:()=>true,now:()=>now};
const s=(i=1):ReviewSchedule=>({id:`12345678-1234-4234-8234-${String(i).padStart(12,'0')}`,preset:'Clean lines',diagramDigest:'1'.repeat(64),createdAt:now,due:now+720000});
function storage(){
  const items=new Map<string,string>();
  return {getItem:(k:string)=>items.get(k)??null,setItem:vi.fn((k:string,v:string)=>{items.set(k,v);})};
}
const grant={name:WORKFLOW_SCHEDULE_LOCK,mode:'exclusive'};
const request=vi.fn(async(_key:string,_options:unknown,callback:(lock:typeof grant|null)=>unknown)=>callback(grant));
function installLocks(){vi.stubGlobal('navigator',{locks:{request}});}
beforeEach(()=>{request.mockReset();request.mockImplementation(async(_key,_opts,cb)=>cb(grant));installLocks();});
afterEach(()=>{vi.unstubAllGlobals();});
describe('durable inert scheduled preset reminders',()=>{
  it('shows missed and exactly due reminders on restart, never claiming an execution',async()=>{
    const store=storage(),old=loadReviewSchedules(store);expect(store.setItem).not.toHaveBeenCalled();
    const saved=await enableReviewSchedule(store,old,s(),{...context,now:()=>now+1000});
    expect(request).toHaveBeenCalledWith(WORKFLOW_SCHEDULE_LOCK,{mode:'exclusive',ifAvailable:true},expect.any(Function));
    expect(Object.keys(saved.entries[0]).sort()).toEqual(['id','preset','diagramDigest','createdAt','due'].sort());
    const restarted=loadReviewSchedules(store);expect(restarted).not.toBe(saved);
    expect(reviewScheduleState(restarted.entries[0],s().due-1)).toBe('upcoming');
    expect(reviewScheduleState(restarted.entries[0],s().due)).toBe('due');
    expect(reviewScheduleState(restarted.entries[0],s().due+10_000_000)).toBe('due');expect(store.setItem).toHaveBeenCalledTimes(1);
    expect(loadReviewSchedules(store).entries).toHaveLength(1);
  });
  it('revokes an upcoming/due entry durably and refuses conflicting writes',async()=>{
    const store=storage(),old=loadReviewSchedules(store),armed=await enableReviewSchedule(store,old,s(),context);
    await expect(enableReviewSchedule(store,old,s(2),context)).rejects.toThrow(/changed/);
    await expect(revokeReviewSchedule(store,armed,s(3).id,context)).rejects.toThrow();
    expect((await revokeReviewSchedule(store,armed,s().id,context)).entries).toEqual([]);
    expect(loadReviewSchedules(store).entries).toEqual([]);
    await expect(revokeReviewSchedule(store,armed,s().id,context)).rejects.toThrow(/changed/);
  });
  it('rejects unknown data, extra action/input fields, duplicates, oversized times and invalid clocks',async()=>{
    const store=storage(),empty=loadReviewSchedules(store);
    for(const fmt of [{...s(),due:now},{...s(),due:now+MAX_REVIEW_DELAY_MS+1},{...s(),createdAt:now+1000},
      {...s(),diagramDigest:'no'},{...s(),preset:'bad\u200E'},{...s(),command:'run something'}]){
      await expect(enableReviewSchedule(store,empty,fmt,context)).rejects.toThrow();
    }
    expect(store.setItem).not.toHaveBeenCalled();
    const armed=await enableReviewSchedule(store,empty,s(),context);
    await expect(enableReviewSchedule(store,armed,s(),context)).rejects.toThrow();
    store.setItem(WORKFLOW_SCHEDULE_KEY,'{"version":2,"entries":[]}');
    expect(()=>loadReviewSchedules(store)).toThrow();await expect(revokeReviewSchedule(store,armed,s().id,context)).rejects.toThrow();
    expect(store.getItem(WORKFLOW_SCHEDULE_KEY)).toContain('"version":2');expect(()=>reviewScheduleState(s(),NaN)).toThrow();
  });
  it('bounds the number of reminders and pins the exact serialized preset diagram',async()=>{
    const store=storage();let view=loadReviewSchedules(store);
    for(let i=0;i<8;i++)view=await enableReviewSchedule(store,view,s(i),context);
    await expect(enableReviewSchedule(store,view,s(9),context)).rejects.toThrow(/Remove/);
    expect(await digestPresetDiagram('shape')).not.toBe(await digestPresetDiagram('shape2'));
    expect(await digestPresetDiagram('shape')).toMatch(/^[0-9a-f]{64}$/);
  });
  it('refuses an unavailable/busy lock without a queued or fallback mutation',async()=>{
    const store=storage(),view=loadReviewSchedules(store);
    vi.stubGlobal('navigator',{});expect(reminderMutationAvailable()).toBe(false);
    await expect(enableReviewSchedule(store,view,s(),context)).rejects.toThrow(/safely edit/);
    installLocks();request.mockImplementationOnce(async(_key,_options,cb)=>cb(null));
    await expect(enableReviewSchedule(store,view,s(),context)).rejects.toThrow(/Another window/);
    expect(store.setItem).not.toHaveBeenCalled();
  });
  it('compares the reviewed snapshot only under the lock and cannot resurrect a revoked entry',async()=>{
    const store=storage(),old=await enableReviewSchedule(store,loadReviewSchedules(store),s(),context);
    let dispatch:((lock:typeof grant)=>unknown)|undefined,resolve:((value:unknown)=>void)|undefined,reject:((why:unknown)=>void)|undefined;
    request.mockImplementationOnce(async(_key,_options,cb)=>new Promise((r,j)=>{dispatch=cb;resolve=r;reject=j;}));
    const waiting=enableReviewSchedule(store,old,s(2),context);
    const removed=await revokeReviewSchedule(store,old,s().id,context);
    expect(removed.entries).toEqual([]);
    try{resolve!(dispatch!(grant));}catch(e){reject!(e);}
    await expect(waiting).rejects.toThrow(/changed in another window/);
    expect(loadReviewSchedules(store).entries).toEqual([]);
    expect(store.setItem).toHaveBeenCalledTimes(2);
  });
  it('retires delayed lock grants when the original controls or time are no longer current',async()=>{
    const store=storage(),view=loadReviewSchedules(store);
    let live=true;
    request.mockImplementationOnce(async(_key,_opts,cb)=>{live=false;return cb(grant);});
    await expect(enableReviewSchedule(store,view,s(),{...context,current:()=>live})).rejects.toThrow(/controls changed/);
    const clock=vi.spyOn(performance,'now');
    try{
      clock.mockReturnValueOnce(1000).mockReturnValueOnce(1000).mockReturnValueOnce(3000);
      await expect(enableReviewSchedule(store,view,s(),context)).rejects.toThrow(/controls changed/);
    }finally{clock.mockRestore();}
    expect(store.setItem).not.toHaveBeenCalled();
  });
});
