import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crashErrorCategory,crashRecordView,crashSharePackage,crashShareText,makeLocalCrashRecord,MAX_LOCAL_CRASH_NOTE,MAX_LOCAL_CRASH_REPORTS } from '../../src/lib/crashReports';
const time=1700000000000;
const canary='PRIVATE_SYNTHETIC_CANARY';
const legacy={id:'old-'+canary,error:'RangeError: '+canary,stack:'stack '+canary,componentStack:canary,description:canary,
  includeSessionData:true,submitted:true,createdAt:time,provider:{key:canary},toolOutput:canary,otherExtra:{session:canary}};
describe('minimal local crash data',()=>{
  it('classifies known error categories without raw messages or hostile names',()=>{
    expect(crashErrorCategory(new TypeError(canary))).toBe('TypeError');
    expect(crashErrorCategory(legacy.error)).toBe('RangeError');
    expect(crashErrorCategory(new Error(canary))).toBe('Error');
    expect(crashErrorCategory(Object.assign(new Error(canary),{name:canary}))).toBe('Unknown error');
    expect(crashErrorCategory({name:'Error',message:canary})).toBe('Unknown error');
    expect(crashErrorCategory(canary)).toBe('Unknown error');
    let reads=0; const changing=new Error(canary);
    Object.defineProperty(changing,'name',{get:()=>++reads===1?'Error':canary});
    expect(crashErrorCategory(changing)).toBe('Error'); expect(reads).toBe(1);
    expect(crashRecordView({error:canary,createdAt:Infinity}).capturedAt).toBeNull();
  });
  it('exports only whitelisted metadata even for legacy raw/extra fields',()=>{
    expect(crashRecordView(legacy)).toEqual({errorCategory:'RangeError',capturedAt:new Date(time).toISOString(),format:'legacy',status:'Legacy share flag (unverified)',markedShared:false,hasLocalNote:false});
    expect(crashSharePackage(legacy)).toEqual({schema:'manus-crash-package/v2',capture:'legacy',capturedAt:new Date(time).toISOString(),errorCategory:'RangeError',containsSessionData:false});
    expect(crashShareText(legacy)).not.toContain(canary);
    expect(crashShareText({...legacy,description:canary,sharedLocallyAt:time})).toEqual(crashShareText(legacy));
    expect(crashRecordView({...legacy,sharedLocallyAt:time}).status).toBe('Marked shared locally (not sent by Manus)');
  });
  it('collects only minimal category and an explicitly entered bounded local note',()=>{
    const report=makeLocalCrashRecord('fresh',new TypeError(canary),'local '+canary,time);
    expect(report).toEqual({id:'fresh',error:'TypeError',captureFormat:'local-minimal-v2',description:'local '+canary,includeSessionData:false,submitted:false,createdAt:time});
    expect(crashRecordView(report).hasLocalNote).toBe(true);
    expect(crashShareText(report)).not.toContain(canary);
    expect(makeLocalCrashRecord('fresh','TypeError','   ',time)).not.toHaveProperty('description');
    expect(()=>makeLocalCrashRecord('fresh','Error','x'.repeat(MAX_LOCAL_CRASH_NOTE+1),time)).toThrow();
  });
});
describe('explicit local report persistence, synthetic storage only',()=>{
  let store: typeof import('../../src/store/useCrashReportStore').useCrashReportStore;
  const storage=new Map<string,string>();
  const storageKey='manus-crash-reports';
  let failWrites=false;
  const persisted=()=>JSON.parse(storage.get(storageKey)!).state.reports;
  beforeAll(async()=>{
    storage.set(storageKey,JSON.stringify({version:0,state:{reports:[legacy],markSharedLocally:'invalid persisted method'}}));
    vi.stubGlobal('localStorage',{getItem:(key:string)=>storage.get(key)??null,setItem:(key:string,value:string)=>{if(failWrites)throw new Error(canary);storage.set(key,value);},removeItem:(key:string)=>storage.delete(key)});
    store=(await import('../../src/store/useCrashReportStore')).useCrashReportStore;
    await store.persist.rehydrate();
  });
  afterAll(()=>vi.unstubAllGlobals());
  it('preserves legacy exactly and records only an explicit minimal save plus optional annotation',()=>{
    expect(store.getState().reports).toEqual([legacy]);
    expect(persisted()).toEqual([legacy]);
    const saved=store.getState().saveLocalReport(new TypeError(canary),'local '+canary);
    expect(saved.ok).toBe(true); if(!saved.ok)throw Error('save failed');
    const [newReport,oldReport]=persisted();
    expect(oldReport).toEqual(legacy); expect(newReport.error).toBe('TypeError'); expect(newReport.submitted).toBe(false);
    expect(newReport).not.toHaveProperty('sharedLocallyAt');
    expect(store.getState().markSharedLocally(saved.id)).toEqual(saved);
    expect(persisted()[0].submitted).toBe(false); expect(persisted()[0].sharedLocallyAt).toBeGreaterThan(0);
    expect(persisted()[1]).toEqual(legacy);
  });
  it('fails honestly on unavailable writes or externally changed storage without destroying records',()=>{
    const before=persisted(); failWrites=true;
    try {
      expect(store.getState().saveLocalReport('Error','')).toMatchObject({ok:false});
      expect(store.getState().markSharedLocally(legacy.id)).toMatchObject({ok:false});
      expect(store.getState().clearReports()).toMatchObject({ok:false});
      expect(store.getState().reports).toEqual(before); expect(persisted()).toEqual(before);
    } finally {failWrites=false;}
    const raw=storage.get(storageKey)!; storage.set(storageKey,'invalid historical data');
    expect(store.getState().saveLocalReport('Error','')).toMatchObject({ok:false});
    expect(storage.get(storageKey)).toBe('invalid historical data'); storage.set(storageKey,raw);
  });
  it('does not evict historical reports at capacity, supports an explicit verified clear',()=>{
    const historical=Array.from({length:MAX_LOCAL_CRASH_REPORTS},(_,i)=>({...legacy,id:'record_'+i}));
    store.setState({reports:historical});
    expect(store.getState().saveLocalReport('Error','')).toMatchObject({ok:false});
    expect(persisted()).toEqual(historical);
    expect(store.getState().clearReports()).toEqual({ok:true}); expect(persisted()).toEqual([]);
  });
});
