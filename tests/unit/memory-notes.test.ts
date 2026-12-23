import { afterEach, describe, expect, it, vi } from 'vitest';
const key = 'manus-workspace-index';
async function setup(initial?: unknown[]) {
  vi.resetModules();
  const storage = new Map<string,string>();
  if(initial)storage.set(key,JSON.stringify({version:0,state:{documents:initial}}));
  vi.stubGlobal('localStorage',{
    getItem:(k:string)=>storage.get(k)??null,
    setItem:(k:string,v:string)=>storage.set(k,v),
    removeItem:(k:string)=>storage.delete(k),
  });
  const {useWorkspaceIndexStore}=await import('../../src/store/useWorkspaceIndexStore');
  return {store:useWorkspaceIndexStore,storage};
}
afterEach(()=>vi.unstubAllGlobals());
describe('manual local notes',()=>{
  it('persists exact plain text and updates the same id, preserving other records',async()=>{
    const {store,storage}=await setup();
    const s=store.getState();
    s.upsertDocument({id:'file:1',source:'file',title:'file',content:'other'});
    const id=s.saveMemoryNote('','  Unicode اردو 🍎\n  ');
    expect(store.getState().documents[0]).toMatchObject({id,source:'memory',title:'Untitled note',content:'  Unicode اردو 🍎\n  '});
    expect(store.getState().search('Unicode')[0].document.id).toBe(id);
    s.saveMemoryNote('Revised','New text',id);
    expect(JSON.parse(storage.get(key)!).state.documents).toEqual(store.getState().documents);
    expect(store.getState().documents).toHaveLength(2);
    s.removeMemoryNote('file:1');
    expect(store.getState().documents).toHaveLength(2);
    expect(()=>s.saveMemoryNote('wrong','replace','file:1')).toThrow();
    s.removeMemoryNote(id);
    expect(store.getState().documents.map(x=>x.id)).toEqual(['file:1']);
    expect(()=>s.saveMemoryNote('stale','edited',id)).toThrow();
  });
  it('enforces UTF-8 byte boundaries, plain text controls, nonempty body, title and count limits',async()=>{
    const {store}=await setup();
    const s=store.getState();
    expect(()=>s.saveMemoryNote('a','🍎'.repeat(1025))).toThrow(/4 KiB/);
    expect(()=>s.saveMemoryNote('a','\u0000bad')).toThrow(/plain text/);
    expect(()=>s.saveMemoryNote('a','   ')).toThrow(/nonempty/);
    expect(()=>s.saveMemoryNote('🍎'.repeat(31),'good')).toThrow(/120/);
    expect(()=>s.saveMemoryNote('two\nlines','good')).toThrow(/single-line/);
    s.saveMemoryNote('🍎'.repeat(30),'🍎'.repeat(1024));
    for(let i=1;i<64;i++)s.saveMemoryNote(String(i),'body');
    expect(()=>s.saveMemoryNote('overflow','body')).toThrow(/64-note/);
    const id=store.getState().documents[0].id;
    expect(s.saveMemoryNote('edit','new',id)).toBe(id);
    expect(store.getState().documents).toHaveLength(64);
  });
  it('never evicts legacy notes or clears them with the ordinary search index',async()=>{
    const note={id:'memory:legacy',source:'memory',title:'Legacy',content:'saved',updatedAt:1};
    const records=Array.from({length:1000},(_,i)=>({id:'file:'+i,source:'file',title:'file',content:'fixture',updatedAt:1}));
    const {store}=await setup([...records,note]);
    const s=store.getState();
    s.upsertDocument({id:'file:increment',source:'file',title:'file',content:'new'});
    expect(store.getState().documents).toHaveLength(1001);
    expect(store.getState().documents).toContainEqual(note);
    expect(()=>s.upsertDocument({id:note.id,source:'file',title:'replace',content:'bad'})).toThrow();
    expect(()=>s.upsertDocument({id:'memory:generic',source:'memory',title:'bypass',content:'bad'})).toThrow();
    s.removeDocument(note.id); s.clearIndex();
    expect(store.getState().documents).toEqual([note]);
  });
});
