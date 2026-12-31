import {beforeEach,afterEach,describe,expect,it,vi} from 'vitest';
import {readDurableAudit,recordDurableAudit,setDurableAudit} from '../../src/agent-core/memory/durableAudit';
import {AuditService,auditService} from '../../src/agent-core/security/audit';
import type {AuditLog} from '../../src/db/schema';
let entries:Map<string,string>;
const now=1700000000000;
beforeEach(()=>{
  entries=new Map();vi.spyOn(Date,'now').mockReturnValue(now);
  vi.stubGlobal('localStorage',{get length(){return entries.size;},key:(i:number)=>[...entries.keys()][i]??null,getItem:(k:string)=>entries.get(k)??null,setItem:(k:string,v:string)=>entries.set(k,v),removeItem:(k:string)=>entries.delete(k)});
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
  it('keeps independent real singleton audit events when another tab commits during the first write',async()=>{
    setDurableAudit(true);
    const original=localStorage.setItem;let interleaved=false,second:Promise<AuditLog>|undefined;
    localStorage.setItem=(k:string,v:string)=>{
      if(!interleaved&&k.startsWith('manus-local-audit/events-v')){
        interleaved=true;second=auditService.writeLog({...raw(),success:false,details:{reason:'cancelled',secret:'DO NOT STORE secondary'}});
      }
      original(k,v);
    };
    const first=await auditService.writeLog(raw());
    localStorage.setItem=original;
    expect(interleaved).toBe(true);const other=await second!;
    const view=readDurableAudit();
    expect(new Set(view.rows.map(r=>r.id))).toEqual(new Set([first.id,other.id]));
    expect(view.rows.find(r=>r.id===other.id)).toMatchObject({event:'tool_execution_end',result:'failed',reason:'cancelled'});
    expect(view.rows.find(r=>r.id===first.id)).toMatchObject({result:'ok'});
    expect([...entries.values()].join('')).not.toMatch(/DO NOT|private|Utility|session_170/i);
    vi.resetModules();const reloaded=await import('../../src/agent-core/memory/durableAudit');
    expect(reloaded.readDurableAudit().rows).toHaveLength(2);
    expect(reloaded.setDurableAudit(false)).toBe(true);expect(entries.size).toBe(0);
  });
  it('keeps both newest concurrent events at the rolling bound and prunes individual oldest leaves',()=>{
    setDurableAudit(true);
    const old=Array.from({length:199},()=>raw());old.forEach(recordDurableAudit);
    const a=raw(),b=raw(),original=localStorage.setItem;let interleaved=false;
    localStorage.setItem=(k:string,v:string)=>{
      if(!interleaved&&k.startsWith('manus-local-audit/events-v')){
        interleaved=true;recordDurableAudit(b);
      }
      original(k,v);
    };
    recordDurableAudit(a);localStorage.setItem=original;
    const view=readDurableAudit(),ids=new Set(view.rows.map(r=>r.id));
    expect(interleaved).toBe(true);expect(view.rows).toHaveLength(200);
    expect(ids.has(a.id)&&ids.has(b.id)).toBe(true);expect(ids.has(old[0].id)).toBe(false);
    expect([...entries.keys()].filter(k=>k.startsWith('manus-local-audit/events-v2/'))).toHaveLength(200);
  });
  it('does not restore revoked-generation events across a concurrent disable and re-enable',()=>{
    setDurableAudit(true);const gen=entries.get('manus-local-audit/enrollment-v1')!;
    const a=raw(),b=raw(),original=localStorage.setItem;let interleaved=false;
    localStorage.setItem=(k:string,v:string)=>{
      if(!interleaved&&k.startsWith('manus-local-audit/events-v')){
        interleaved=true;expect(setDurableAudit(false)).toBe(true);expect(setDurableAudit(true)).toBe(true);recordDurableAudit(b);
      }
      original(k,v);
    };
    recordDurableAudit(a);localStorage.setItem=original;
    expect(interleaved).toBe(true);expect(entries.get('manus-local-audit/enrollment-v1')).not.toBe(gen);
    expect(readDurableAudit().rows.map(r=>r.id)).toEqual([b.id]);
    expect([...entries.keys()].some(k=>k.includes(gen))).toBe(false);
    expect([...entries.values()].join('')).not.toMatch(/DO NOT|private|Utility/);
  });
  it('fails closed on altered leaf contents and cleans an abandoned generation without losing valid current records',async()=>{
    setDurableAudit(true);const a=raw(),b=raw();recordDurableAudit(a);recordDurableAudit(b);
    const key=[...entries.keys()].find(k=>k.endsWith(a.id))!;
    entries.set(key,JSON.stringify({...JSON.parse(entries.get(key)!),secret:'DO NOT expose'}));
    const oldGen=crypto.randomUUID();
    entries.set('manus-local-audit/events-v2/'+oldGen+'/'+now+'/'+a.id,JSON.stringify({id:a.id,at:now,event:'tool_execution_end',actor:'agent',result:'ok'}));
    const view=readDurableAudit();
    expect(view.rows.map(r=>r.id)).toEqual([b.id]);expect(view.partial).toBe(true);
    expect(entries.has(key)).toBe(false);expect([...entries.keys()].some(k=>k.includes(oldGen))).toBe(false);
    expect([...entries.values()].join('')).not.toContain('DO NOT expose');
  });
  it('migrates a bounded valid legacy snapshot to independent metadata leaves without changing prior event identity',()=>{
    setDurableAudit(true);const enrollment=entries.get('manus-local-audit/enrollment-v1')!,id=crypto.randomUUID();
    const legacy='manus-local-audit/events-v1';
    entries.set(legacy,JSON.stringify({schema:1,enrollment,rows:[{id,at:now,event:'tool_execution_start',actor:'agent',private:'DO NOT STORE'}]}));
    const event=raw();recordDurableAudit(event);
    const found=readDurableAudit().rows;
    expect(found).toHaveLength(2);expect(found).toContainEqual({id,at:now,event:'tool_execution_start',actor:'agent'});
    expect(found.some(r=>r.id===event.id)).toBe(true);expect(entries.has(legacy)).toBe(false);
    expect([...entries.values()].join('')).not.toMatch(/DO NOT STORE|private/);
    expect([...entries.keys()].filter(k=>k.startsWith('manus-local-audit/events-v2/'))).toHaveLength(2);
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
