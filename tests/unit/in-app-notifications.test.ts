import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { InAppNotificationStore, MAX_IN_APP_NOTICES, type LifecycleNotice } from '../../src/agent-core/os/NotificationService';

afterEach(()=>vi.useRealTimers());
describe('generic in-app lifecycle notices',()=>{
  it('accepts only known fixed kinds, not raw payloads or unknown notification destinations',()=>{
    const store=new InAppNotificationStore(),canary='SYNTHETIC_PRIVATE_TASK_PAYLOAD';
    expect(store.publish(canary as LifecycleNotice)).toBeUndefined();
    expect(store.getSnapshot()).toEqual([]);
    Reflect.apply(store.publish,store,['task-failed',{sessionId:canary,error:canary,content:canary}]);
    const row=store.getSnapshot()[0];
    expect(row).toMatchObject({title:'Task did not finish',type:'error',read:false});
    expect(Object.keys(row).sort()).toEqual(['id','message','read','timestamp','title','type']);
    expect(JSON.stringify(row)).not.toContain(canary);
    expect(Object.isFrozen(row)).toBe(true);
    expect(Object.isFrozen(store.getSnapshot())).toBe(true);
  });
  it('records each distinct supplied actual lifecycle kind and never auto-expires it',()=>{
    vi.useFakeTimers();
    const store=new InAppNotificationStore();
    const ids=['task-completed','task-failed','task-stopped','legacy-breakpoint-recorded'].map(kind=>store.publish(kind as LifecycleNotice));
    expect(new Set(ids).size).toBe(4);
    expect(store.getSnapshot().map(row=>row.title)).toEqual(['Legacy breakpoint recorded','Task stopped','Task did not finish','Task completed']);
    vi.advanceTimersByTime(60_000);
    expect(store.getSnapshot()).toHaveLength(4);
  });
  it('bounded retention preserves latest notices and replaces only the oldest at capacity',()=>{
    const store=new InAppNotificationStore();
    const ids=Array.from({length:MAX_IN_APP_NOTICES+2},()=>store.publish('task-completed'));
    expect(store.getSnapshot()).toHaveLength(MAX_IN_APP_NOTICES);
    expect(store.getSnapshot().map(row=>row.id)).toEqual(ids.slice(2).reverse());
  });
  it('supports only explicit per-notice read/dismiss, mark all read and dismiss all',()=>{
    const store=new InAppNotificationStore();
    const done=store.publish('task-completed')!,failed=store.publish('task-failed')!;
    const before=store.getSnapshot();
    store.markRead('missing');store.dismiss('missing');
    expect(store.getSnapshot()).toBe(before);
    store.markRead(done);
    expect(store.getSnapshot().find(row=>row.id===done)?.read).toBe(true);
    expect(store.getSnapshot().find(row=>row.id===failed)?.read).toBe(false);
    store.markAllRead();
    expect(store.getSnapshot().every(row=>row.read)).toBe(true);
    store.dismiss(done);
    expect(store.getSnapshot().map(row=>row.id)).toEqual([failed]);
    store.dismissAll();
    expect(store.getSnapshot()).toEqual([]);
  });
  it('a broken subscriber cannot interrupt a task status or another listener',()=>{
    const store=new InAppNotificationStore();
    const broken=store.subscribe(()=>{throw Error('synthetic subscriber');});
    const healthy=vi.fn(), off=store.subscribe(healthy);
    expect(()=>store.publish('task-completed')).not.toThrow();
    expect(healthy).toHaveBeenCalledOnce();
    off();broken();
    store.publish('task-failed');
    expect(healthy).toHaveBeenCalledOnce();
  });
  it('app source no longer invokes OS Notification or raw legacy notification senders',()=>{
    const src=fileURLToPath(new URL('../../src/',import.meta.url));
    const files=(folder:string):string[]=>readdirSync(folder,{withFileTypes:true}).flatMap(entry=>{
      const path=join(folder,entry.name);return entry.isDirectory()?files(path):/\.[jt]sx?$/.test(entry.name)?[path]:[];
    });
    for(const path of files(src))expect(readFileSync(path,'utf8'),path)
      .not.toMatch(/\bnew\s+Notification\s*\(|\bNotification\.(?:requestPermission|permission)\b|\bNotificationService\.requestPermission\s*\(|\bin-app-notification\b|\bagent-needs-approval\b/);
    const canvas=readFileSync(join(src,'components/layout/WorkspaceCanvas.tsx'),'utf8');
    expect(canvas).toContain('if (events.length === processedEventCountRef.current) return;');
    expect(canvas).toContain("NotificationService.publish('task-completed')");
    expect(canvas).toContain("NotificationService.publish('task-failed')");
  });
});
