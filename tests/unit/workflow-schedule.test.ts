import {describe,expect,it,vi} from 'vitest';
import {digestPresetDiagram,enableReviewSchedule,loadReviewSchedules,MAX_REVIEW_DELAY_MS,reviewScheduleState,
  revokeReviewSchedule,WORKFLOW_SCHEDULE_KEY,type ReviewSchedule} from '../../src/agent-core/workflows/workflowSchedule';
const now=Date.parse('2026-12-31T03:00:00Z');
const s=(i=1):ReviewSchedule=>({id:`12345678-1234-4234-8234-${String(i).padStart(12,'0')}`,preset:'Clean lines',diagramDigest:'1'.repeat(64),createdAt:now,due:now+720000});
function storage(){
  const items=new Map<string,string>();
  return {getItem:(k:string)=>items.get(k)??null,setItem:vi.fn((k:string,v:string)=>{items.set(k,v);})};
}
describe('durable inert scheduled preset reminders',()=>{
  it('shows missed and exactly due reminders on restart, never claiming an execution',()=>{
    const store=storage(),old=loadReviewSchedules(store);expect(store.setItem).not.toHaveBeenCalled();
    const saved=enableReviewSchedule(store,old,s(),now+1000);
    expect(Object.keys(saved.entries[0]).sort()).toEqual(['id','preset','diagramDigest','createdAt','due'].sort());
    const restarted=loadReviewSchedules(store);expect(restarted).not.toBe(saved);
    expect(reviewScheduleState(restarted.entries[0],s().due-1)).toBe('upcoming');
    expect(reviewScheduleState(restarted.entries[0],s().due)).toBe('due');
    expect(reviewScheduleState(restarted.entries[0],s().due+10_000_000)).toBe('due');expect(store.setItem).toHaveBeenCalledTimes(1);
    expect(loadReviewSchedules(store).entries).toHaveLength(1);
  });
  it('revokes an upcoming/due entry durably and refuses conflicting writes',()=>{
    const store=storage(),old=loadReviewSchedules(store),armed=enableReviewSchedule(store,old,s(),now);
    expect(()=>enableReviewSchedule(store,old,s(2),now)).toThrow(/changed/);
    expect(()=>revokeReviewSchedule(store,armed,s(3).id)).toThrow();
    expect(revokeReviewSchedule(store,armed,s().id).entries).toEqual([]);
    expect(loadReviewSchedules(store).entries).toEqual([]);
    expect(()=>revokeReviewSchedule(store,armed,s().id)).toThrow(/changed/);
  });
  it('rejects unknown data, extra action/input fields, duplicates, oversized times and invalid clocks',()=>{
    const store=storage(),empty=loadReviewSchedules(store);
    for(const fmt of [{...s(),due:now},{...s(),due:now+MAX_REVIEW_DELAY_MS+1},{...s(),createdAt:now+1000},
      {...s(),diagramDigest:'no'},{...s(),preset:'bad\u200E'},{...s(),command:'run something'}]){
      expect(()=>enableReviewSchedule(store,empty,fmt,now)).toThrow();
    }
    expect(store.setItem).not.toHaveBeenCalled();
    const armed=enableReviewSchedule(store,empty,s(),now);
    expect(()=>enableReviewSchedule(store,armed,s(),now)).toThrow();
    store.setItem(WORKFLOW_SCHEDULE_KEY,'{"version":2,"entries":[]}');
    expect(()=>loadReviewSchedules(store)).toThrow();expect(()=>revokeReviewSchedule(store,armed,s().id)).toThrow();
    expect(store.getItem(WORKFLOW_SCHEDULE_KEY)).toContain('"version":2');expect(()=>reviewScheduleState(s(),NaN)).toThrow();
  });
  it('bounds the number of reminders and pins the exact serialized preset diagram',async()=>{
    const store=storage();let view=loadReviewSchedules(store);
    for(let i=0;i<8;i++)view=enableReviewSchedule(store,view,s(i),now);
    expect(()=>enableReviewSchedule(store,view,s(9),now)).toThrow(/Remove/);
    expect(await digestPresetDiagram('shape')).not.toBe(await digestPresetDiagram('shape2'));
    expect(await digestPresetDiagram('shape')).toMatch(/^[0-9a-f]{64}$/);
  });
});
