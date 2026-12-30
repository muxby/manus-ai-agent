import {describe,expect,it} from 'vitest';
import {acceptSelectedIntegrationQueueRecord} from '../../src/agent-core/agentSelectedMcpQueueLease';
import type {TaskQueueItem} from '../../src/store/useTaskQueueStore';
const queued=():TaskQueueItem=>({id:'task',sessionId:'session',title:'Selected integration task',payload:'exact accepted task',
  status:'queued',createdAt:1,updatedAt:1,attempts:0,historyIsolated:true,profileId:'profile',attachmentCount:undefined,requiresLocalNote:undefined});
const started=(task:TaskQueueItem):TaskQueueItem=>({...task,status:'running',startedAt:2,updatedAt:2,attempts:1,error:undefined});
describe('exact accepted selected integration queue record',()=>{
  it('permits only its one actual observed queued to running record transition',()=>{
    const task=queued(),lease=acceptSelectedIntegrationQueueRecord(task)!;
    expect(lease.current([task])).toBe(true);expect(lease.runningRecord()).toBeUndefined();
    const next=started(task);
    expect(lease.observe([next],[task])).toBe(true);
    expect(lease.current([next])).toBe(true);expect(lease.runningRecord()).toBe(next);
    expect(lease.observe([next],[next])).toBe(true);
  });
  it('retires equal-field queued and running object replacements even after restoration',()=>{
    const task=queued(),q=acceptSelectedIntegrationQueueRecord(task)!;
    expect(q.observe([{...task}],[task])).toBe(false);expect(q.current([task])).toBe(false);
    const t=queued(),l=acceptSelectedIntegrationQueueRecord(t)!,r=started(t);
    expect(l.observe([r],[t])).toBe(true);
    expect(l.observe([{...r}],[r])).toBe(false);expect(l.current([r])).toBe(false);expect(l.runningRecord()).toBeUndefined();
  });
  it('does not silently adopt a running copy at an arbitrary recheck or allow retry',()=>{
    const t=queued(),lease=acceptSelectedIntegrationQueueRecord(t)!;
    expect(lease.current([started(t)])).toBe(false);expect(lease.current([t])).toBe(false);
    expect(acceptSelectedIntegrationQueueRecord({...t,attempts:1})).toBeUndefined();
  });
  it('rejects changed history, profile, note/attachment flags and immutable payload even during a nominal start',()=>{
    for(const change of [{historyIsolated:undefined},{profileId:'other'},{requiresLocalNote:true},{attachmentCount:1},{payload:'substitution'}] as Partial<TaskQueueItem>[]){
      const t=queued(),l=acceptSelectedIntegrationQueueRecord(t)!;
      expect(l.observe([{...started(t),...change}],[t])).toBe(false);expect(l.current([t])).toBe(false);
    }
  });
  it('retires in-place changes, duplicates and missing or foreign task records',()=>{
    const t=queued(),l=acceptSelectedIntegrationQueueRecord(t)!,r=started(t);
    expect(l.observe([r],[t])).toBe(true);r.profileId='other';
    expect(l.observe([r],[r])).toBe(false);r.profileId='profile';expect(l.current([r])).toBe(false);
    const a=queued(),b=acceptSelectedIntegrationQueueRecord(a)!;expect(b.observe([a,{...a}],[a])).toBe(false);
    const c=queued(),d=acceptSelectedIntegrationQueueRecord(c)!;expect(d.observe([],[c])).toBe(false);
  });
});
