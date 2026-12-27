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


describe('local index body-only search excerpts',()=>{
  it('locates early and late body matches despite long titles and stored paths without changing the index',async()=>{
    const early='EARLYCANARY '+ 'x'.repeat(220);
    const late='z'.repeat(220)+' LATECANARY '+ 'q'.repeat(220);
    const {store,storage}=await setup([
      {id:'memory:early',source:'memory',title:'A'.repeat(100),content:early,updatedAt:1},
      {id:'file:late',source:'file',title:'B'.repeat(110),path:'folder/'.repeat(25)+'file.txt',content:late,updatedAt:2},
    ]);
    const before=storage.get(key);
    const first=store.getState().search('earlycanary');
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({document:{id:'memory:early'},score:1,highlights:[early.slice(0,'EARLYCANARY'.length+120).trim()]});
    const second=store.getState().search('latecanary');
    const at=late.indexOf('LATECANARY');
    expect(second).toHaveLength(1);
    expect(second[0]).toMatchObject({document:{id:'file:late'},score:1,
      highlights:[late.slice(at-60,at+'LATECANARY'.length+120).trim()]});
    expect(storage.get(key)).toBe(before);
  });

  it('maps Unicode case expansion to the original match and never cuts a surrogate pair at excerpt boundaries',async()=>{
    // Left and right context cuts would each land halfway through a valid
    // surrogate pair. The long dotted-I prefix also expands on lowercasing.
    const term='UNICODECANARY';
    const body='İ'.repeat(80)+'🍎'+'x'.repeat(59)+term+'y'.repeat(119)+'🍎end';
    const {store,storage}=await setup();
    const id=store.getState().saveMemoryNote('Synthetic Unicode note',body);
    const before=storage.get(key);
    expect(store.getState().search(term.toLowerCase())).toMatchObject([
      {document:{id},score:1,highlights:['x'.repeat(59)+term+'y'.repeat(119)]},
    ]);
    const {workspaceIndexBodyExcerpt}=await import('../../src/store/useWorkspaceIndexStore');
    expect(workspaceIndexBodyExcerpt('p'.repeat(179)+'🍎end')).toBe('p'.repeat(179));
    expect(storage.get(key)).toBe(before);
  });

  it('keeps title/path ranking and uses the ordinary body excerpt for metadata-only or unmappable contextual casing',async()=>{
    const {store,storage}=await setup([
      {id:'memory:title',source:'memory',title:'METAONLY',content:'p'.repeat(179)+'🍎end',updatedAt:1},
      {id:'file:path',source:'file',title:'Document',path:'folder/METAONLY.txt',content:'Other body text',updatedAt:1},
      {id:'memory:body',source:'memory',title:'Body note',content:'METAONLY appears here',updatedAt:1},
      // Greek final sigma is contextual: the full lowercase string differs
      // from individually lowercased characters. The score remains a hit.
      {id:'memory:context',source:'memory',title:'Context',content:'ΟΣ CONTEXTCANARY',updatedAt:1},
      {id:'memory:mixed',source:'memory',title:'HEADMATCH',content:'z'.repeat(220)+' BODYMATCH rest',updatedAt:1},
    ]);
    const before=storage.get(key);
    const {workspaceIndexBodyExcerpt}=await import('../../src/store/useWorkspaceIndexStore');
    const results=store.getState().search('metaonly');
    expect(results.map(r=>[r.document.id,r.score])).toEqual([['memory:title',3],['file:path',1],['memory:body',1]]);
    expect(results.map(r=>r.highlights)).toEqual([[],[],['METAONLY appears here']]);
    expect(workspaceIndexBodyExcerpt(results[0].document.content)).toBe('p'.repeat(179));
    expect(store.getState().search('contextcanary')).toMatchObject([{document:{id:'memory:context'},score:1,highlights:[]}]);
    expect(workspaceIndexBodyExcerpt('ΟΣ CONTEXTCANARY')).toBe('ΟΣ CONTEXTCANARY');
    const mixed=store.getState().search('headmatch bodymatch');
    expect(mixed).toMatchObject([{document:{id:'memory:mixed'},score:4,highlights:['z'.repeat(59)+' BODYMATCH rest']}]);
    expect(storage.get(key)).toBe(before);
  });
});

describe('Unicode queries in the local workspace index',()=>{
  it('finds Urdu body text and ranks an Urdu title above a body without changing saved text',async()=>{
    const body='پہلا سبق اردو ہے';
    const {store,storage}=await setup([
      {id:'memory:body',source:'memory',title:'Local fixture',content:body,updatedAt:1},
      {id:'memory:title',source:'memory',title:'اردو',content:'Unrelated body',updatedAt:2},
    ]);
    const before=storage.get(key);
    const hits=store.getState().search('اردو');
    expect(hits.map(hit=>[hit.document.id,hit.score,hit.highlights])).toEqual([
      ['memory:title',3,[]],['memory:body',1,[body]],
    ]);
    expect(storage.get(key)).toBe(before);
  });

  it('keeps combining marks and path punctuation, without broadening to fuzzy or mark-only matches',async()=>{
    const {store}=await setup();
    const state=store.getState();
    const first=state.saveMemoryNote('fixture A','دَرْس 課題/۲.txt');
    state.saveMemoryNote('fixture B','دُرْس 課題/۳.txt');
    for(const query of ['دَرْس','課題/۲.txt'])expect(state.search(query).map(hit=>hit.document.id)).toEqual([first]);
    for(const query of ['َ','،！？','🙂'])expect(state.search(query)).toEqual([]);
  });
});
