import {beforeEach,afterEach,describe,expect,it,vi} from 'vitest';
import {readDurableAudit,recordDurableAudit,setDurableAudit} from '../../src/agent-core/memory/durableAudit';
import {AuditService} from '../../src/agent-core/security/audit';
import type {AuditLog} from '../../src/db/schema';
let entries:Map<string,string>;
const now=1700000000000;
beforeEach(()=>{
  entries=new Map();vi.spyOn(Date,'now').mockReturnValue(now);
  vi.stubGlobal('localStorage',{getItem:(k:string)=>entries.get(k)??null,setItem:(k:string,v:string)=>entries.set(k,v),removeItem:(k:string)=>entries.delete(k)});
});
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});
const raw=():AuditLog=>({id:crypto.randomUUID(),timestamp:now,event_type:'tool_execution_end',actor:'agent',success:true,
  url:'https://private.test/person',tool_name:'Utility.wordCount',session_id:'session_1700000000000',
  details:{secret:'DO NOT STORE inputs and results'},file_path:'/private/files',input_hash:'private-hash'});
describe('retained audit projection',()=>{
  it('starts empty and never persists before opt-in; enables without backfilling fake history',()=>{
    recordDurableAudit(raw());expect(entries.size).toBe(0);expect(readDurableAudit().rows).toEqual([]);
    setDurableAudit(true);expect(readDurableAudit()).toEqual({available:true,enabled:true,rows:[]});
  });
  it('persists only projected, deduplicated real service writes, never payloads or even origin/session/tool',async()=>{
    setDurableAudit(true);
    const event=await new AuditService().writeLog(raw());recordDurableAudit(event);recordDurableAudit(event);
    expect(readDurableAudit().rows).toEqual([{id:event.id,at:now,event:'tool_execution_end',actor:'agent',result:'ok'}]);
    expect([...entries.values()].join('')).not.toMatch(/private|Utility|DO NOT|input_hash|session_1700000000000/i);
    vi.resetModules(); const reloaded=await import('../../src/agent-core/memory/durableAudit');
    expect(reloaded.readDurableAudit().rows).toHaveLength(1);
    expect(reloaded.setDurableAudit(false)).toBe(true);expect(entries.size).toBe(0);
  });
  it('preserves only confirmed fixed pre-execution reasons on failed tool ends, never free-form diagnostics',()=>{
    setDurableAudit(true);
    recordDurableAudit({...raw(),success:false,details:{reason:'permission_not_granted'}});
    recordDurableAudit({...raw(),success:false,details:{reason:'cancelled'}});
    recordDurableAudit({...raw(),success:false,details:{reason:'A private user diagnostic'}});
    recordDurableAudit({...raw(),success:true,details:{reason:'cancelled'}});
    expect(readDurableAudit().rows.map(e=>e.reason)).toEqual([undefined,undefined,'cancelled','permission_not_granted']);
    expect([...entries.values()].join('')).not.toContain('private user diagnostic');
  });
  it('bounds to 200 actual events, expires by event age, never trusts unknown event types or malformed data',()=>{
    setDurableAudit(true);
    const first=raw();recordDurableAudit(first);
    for(let i=0;i<201;i++)recordDurableAudit(raw());
    recordDurableAudit({...raw(),event_type:'unvalidated-free-text'});
    expect(readDurableAudit().rows).toHaveLength(200);expect(readDurableAudit().rows.find(r=>r.id===first.id)).toBeUndefined();
    vi.spyOn(Date,'now').mockReturnValue(now+7*86400000);
    expect(readDurableAudit().rows).toHaveLength(0);
    expect([...entries.keys()].some(k=>k.includes('events'))).toBe(false);
    const key='manus-local-audit/events-v1';entries.set(key,'not-json');
    expect(readDurableAudit().rows).toEqual([]);expect(entries.has(key)).toBe(false);
  });
  it('reports a quota gap without retaining failed payloads or inventing successes',()=>{
    setDurableAudit(true);const original=localStorage.setItem;
    localStorage.setItem=()=>{throw Error('full');};
    expect(()=>recordDurableAudit(raw())).not.toThrow();
    expect(readDurableAudit()).toEqual({enabled:true,available:true,partial:true,rows:[]});
    expect([...entries.values()].join('')).not.toMatch(/private|DO NOT/i);
    localStorage.setItem=original;setDurableAudit(false);
  });
  it('a blocked storage adapter cannot alter an action result',()=>{
    vi.stubGlobal('localStorage',{getItem(){throw Error('blocked');}});
    expect(()=>recordDurableAudit(raw())).not.toThrow();
    expect(readDurableAudit()).toEqual({enabled:false,available:false,rows:[]});expect(setDurableAudit(true)).toBe(false);
  });
});
