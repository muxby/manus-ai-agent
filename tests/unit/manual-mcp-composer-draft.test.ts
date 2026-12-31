import {afterEach,describe,expect,it,vi} from 'vitest';
import { manualManifest, manualArgumentHelpText, type ManualManifest } from '../../src/agent-core/mcp/ManualToolContract';
import {
  prepareManualMcpDraft, commitManualMcpDraft, discardManualMcpDraft,
} from '../../src/lib/manualMcpComposerDraft';
import { MAX_SAVED_COMPOSER_DRAFT_BYTES, SessionComposerDrafts, composerDraftKey } from '../../src/lib/composerDrafts';
import { globalRegistry } from '../../src/tools/registry';

const annotation={readOnlyHint:true,destructiveHint:false,openWorldHint:false};
function manifest(){
  return manualManifest('http://127.0.0.1:8765/private-endpoint-canary','2025-11-25',
    {name:'private-server-canary',version:'private-version-canary'},
    {tools:[{name:'count_chars_fixture',title:'private-tool-title-canary',description:'private-tool-description-canary',
      annotations:annotation,inputSchema:{type:'object',additionalProperties:false,required:['label','count'],
        title:'private-schema-title-canary',description:'private-schema-description-canary',
        properties:{
          label:{type:'string',minLength:2,maxLength:80,title:'private-field-title-canary',
            description:'private-field-description-canary',enum:['private-enum-canary','other secret choice']},
          count:{type:'integer',minimum:0,maximum:10},
          optional:{type:'boolean'},
        }}}]},'count_chars_fixture');
}
function localDrafts(){
  const values=new Map<string,string>();
  const store={getItem:vi.fn((key:string)=>values.get(key)??null),
    setItem:vi.fn((key:string,value:string)=>{values.set(key,value);}),
    removeItem:vi.fn((key:string)=>{values.delete(key);})};
  const drafts=new SessionComposerDrafts(()=>store);
  drafts.selectOwner('session_1000000000000');
  return {drafts,store,values};
}
afterEach(()=>vi.restoreAllMocks());

describe('reviewed local MCP argument-help draft (not executable MCP access)',()=>{
  it('projects only the bounded validated structural metadata, with no raw server data or callable default tool',()=>{
    const fetch=vi.spyOn(globalThis,'fetch');
    const m=manifest();
    const text=manualArgumentHelpText(m);
    expect(text).toContain('untrusted local MCP contract');
    expect(text).toContain('normal Manus agent cannot invoke MCP using this draft.');
    expect(text).toContain('separately approve a manual call');
    expect(text).not.toMatch(/private-.*-canary|other secret choice|127\.0\.0\.1|http:\/\//);
    const report=JSON.parse(text.slice(text.lastIndexOf('\n\n')+2));
    expect(report).toEqual({reportedToolName:'count_chars_fixture',fields:[
      {key:'count',type:'integer',required:true,minimum:0,maximum:10},
      {key:'label',type:'string',required:true,minLength:2,maxLength:80,enumChoicesOmitted:2},
      {key:'optional',type:'boolean',required:false},
    ]});
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(4096);
    expect(()=>manualArgumentHelpText({...m} as ManualManifest)).toThrow();
    expect(globalRegistry.getByName(m.toolName)).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps all 16 bounded field summaries intact or refuses rather than truncating',()=>{
    const fields=Object.fromEntries(Array.from({length:16},(_,i)=>[
      'field_'+String(i).padStart(2,'0')+'x'.repeat(29),{type:'integer',minimum:0,maximum:Number.MAX_SAFE_INTEGER}
    ]));
    const m=manualManifest('http://127.0.0.1:8765/mcp','2025-11-25',{name:'Local',version:'1'},
      {tools:[{name:'bounded',annotations:annotation,inputSchema:{type:'object',properties:fields}}]},'bounded');
    const text=manualArgumentHelpText(m);
    const parsed=JSON.parse(text.slice(text.lastIndexOf('\n\n')+2));
    expect(parsed.fields).toHaveLength(16);
    expect(parsed.fields.map((field:{key:string})=>field.key)).toEqual(Object.keys(fields));
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(4096);
  });

  it('adds only an immutable explicitly reviewed summary once to the exact selected draft, preserving previous bytes',()=>{
    const {drafts,store}=localDrafts(),m=manifest(),signal=new AbortController().signal;
    const scope=drafts.getScope();
    const previous='existing draft  \n';
    drafts.update(scope,previous);
    store.setItem.mockClear();
    const execute=vi.spyOn(globalRegistry,'execute');
    const fetch=vi.spyOn(globalThis,'fetch');
    const review=prepareManualMcpDraft(m,signal,drafts);
    expect(Object.isFrozen(review)).toBe(true);expect(review.scope).toBe(scope);
    expect(drafts.snapshot(scope).text).toBe(previous);
    expect(store.setItem).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
    expect(commitManualMcpDraft(review,m,signal,drafts)).toEqual({ok:true,scope});
    expect(drafts.snapshot(scope).text).toBe(previous+'\n\n'+review.text);
    expect(store.setItem).toHaveBeenCalledOnce();
    expect(store.setItem).toHaveBeenCalledWith(composerDraftKey(scope.owner),previous+'\n\n'+review.text);
    expect(commitManualMcpDraft(review,m,signal,drafts).ok).toBe(false);
    expect(store.setItem).toHaveBeenCalledOnce();
    expect(execute).not.toHaveBeenCalled();expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses stale session A→B→A, revoked selection, substituted manifest/signal/store, and fabricated or discarded review',()=>{
    const {drafts,store,values}=localDrafts(),m=manifest();
    const a=drafts.getScope();
    drafts.update(a,'A private draft');
    const signal=new AbortController().signal;
    const review=prepareManualMcpDraft(m,signal,drafts);
    drafts.selectOwner('session_2000000000000');
    drafts.update(drafts.getScope(),'B private draft');
    drafts.selectOwner(a.owner);
    store.setItem.mockClear();
    expect(commitManualMcpDraft(review,m,signal,drafts)).toMatchObject({ok:false});
    expect(drafts.snapshot(drafts.getScope()).text).toBe('A private draft');
    expect(values.get(composerDraftKey('session_2000000000000')!)).toBe('B private draft');
    const abort=new AbortController();
    const revoked=prepareManualMcpDraft(m,abort.signal,drafts);
    abort.abort();
    expect(commitManualMcpDraft(revoked,m,abort.signal,drafts).ok).toBe(false);
    expect(()=>prepareManualMcpDraft(m,abort.signal,drafts)).toThrow();
    let fresh=prepareManualMcpDraft(m,signal,drafts);
    expect(commitManualMcpDraft(fresh,manifest(),signal,drafts).ok).toBe(false);
    expect(commitManualMcpDraft(fresh,m,signal,drafts).ok).toBe(false);
    fresh=prepareManualMcpDraft(m,signal,drafts);
    expect(commitManualMcpDraft(fresh,m,new AbortController().signal,drafts).ok).toBe(false);
    fresh=prepareManualMcpDraft(m,signal,drafts);
    expect(commitManualMcpDraft(fresh,m,signal,localDrafts().drafts).ok).toBe(false);
    fresh=prepareManualMcpDraft(m,signal,drafts);
    expect(commitManualMcpDraft({...fresh},m,signal,drafts).ok).toBe(false);
    discardManualMcpDraft(fresh);
    expect(commitManualMcpDraft(fresh,m,signal,drafts).ok).toBe(false);
    expect(store.setItem).not.toHaveBeenCalled();
    drafts.selectOwner(undefined);
    expect(()=>prepareManualMcpDraft(m,signal,drafts)).toThrow();
  });

  it('refuses over-limit or unavailable target draft instead of clearing or overwriting existing local text',()=>{
    const m=manifest(),signal=new AbortController().signal,{drafts,store}=localDrafts();
    const scope=drafts.getScope(),previous='x'.repeat(MAX_SAVED_COMPOSER_DRAFT_BYTES-10);
    drafts.update(scope,previous);store.setItem.mockClear();store.removeItem.mockClear();
    const review=prepareManualMcpDraft(m,signal,drafts);
    expect(commitManualMcpDraft(review,m,signal,drafts)).toMatchObject({ok:false,message:expect.stringContaining('exceed')});
    expect(drafts.snapshot(scope).text).toBe(previous);
    expect(store.setItem).not.toHaveBeenCalled();expect(store.removeItem).not.toHaveBeenCalled();
    const unavailable=localDrafts();
    unavailable.store.getItem.mockImplementation(()=>{throw Error('private-storage-error');});
    const pending=prepareManualMcpDraft(m,signal,unavailable.drafts);
    expect(commitManualMcpDraft(pending,m,signal,unavailable.drafts)).toMatchObject({
      ok:false,message:expect.stringContaining('storage warning'),
    });
    expect(unavailable.store.setItem).not.toHaveBeenCalled();expect(unavailable.store.removeItem).not.toHaveBeenCalled();
  });

  it.each(['get','set'] as const)('preserves cached and saved draft on fresh storage %s failure, with no delete fallback or stale retry',failure=>{
    const {drafts,store,values}=localDrafts(),m=manifest(),signal=new AbortController().signal;
    const scope=drafts.getScope(),key=composerDraftKey(scope.owner)!,previous='Existing exact draft  \n';
    drafts.update(scope,previous);
    const cached=drafts.snapshot(scope),review=prepareManualMcpDraft(m,signal,drafts);
    store.setItem.mockClear();store.removeItem.mockClear();
    const execute=vi.spyOn(globalRegistry,'execute'),fetch=vi.spyOn(globalThis,'fetch');
    if(failure==='get')store.getItem.mockImplementationOnce(()=>{throw Error('synthetic storage read failure');});
    else store.setItem.mockImplementationOnce(()=>{throw Error('synthetic storage quota failure');});
    expect(commitManualMcpDraft(review,m,signal,drafts)).toMatchObject({ok:false,message:expect.stringContaining('Could not save')});
    expect(drafts.snapshot(scope)).toBe(cached);expect(values.get(key)).toBe(previous);
    expect(store.setItem).toHaveBeenCalledTimes(failure==='set'?1:0);
    expect(store.removeItem).not.toHaveBeenCalled();
    store.setItem.mockClear();
    expect(commitManualMcpDraft(review,m,signal,drafts).ok).toBe(false);
    expect(store.setItem).not.toHaveBeenCalled();
    const fresh=prepareManualMcpDraft(m,signal,drafts);
    expect(commitManualMcpDraft(fresh,m,signal,drafts)).toEqual({ok:true,scope});
    expect(values.get(key)).toBe(previous+'\n\n'+fresh.text);
    expect(store.removeItem).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['other view changed the draft',null])('refuses a freshly observed second-view saved change (%s) without touching either copy',replacement=>{
    const {drafts,store,values}=localDrafts(),m=manifest(),signal=new AbortController().signal;
    const scope=drafts.getScope(),key=composerDraftKey(scope.owner)!;
    drafts.update(scope,'Existing cached draft');
    const cached=drafts.snapshot(scope),review=prepareManualMcpDraft(m,signal,drafts);
    const otherKey=composerDraftKey('session_2000000000000')!;
    values.set(otherKey,'Other session unchanged');
    if(replacement===null)values.delete(key);else values.set(key,replacement);
    store.setItem.mockClear();store.removeItem.mockClear();
    expect(commitManualMcpDraft(review,m,signal,drafts)).toMatchObject({ok:false,message:expect.stringContaining('Nothing was overwritten')});
    expect(drafts.snapshot(scope)).toBe(cached);expect(values.get(key)??null).toBe(replacement);
    expect(values.get(otherKey)).toBe('Other session unchanged');
    expect(store.setItem).not.toHaveBeenCalled();expect(store.removeItem).not.toHaveBeenCalled();
    // Explicit reselection reads the latest saved value. A new review is
    // required; the old one cannot target the same-ID newer session epoch.
    drafts.selectOwner('session_2000000000000');drafts.selectOwner(scope.owner);
    const newScope=drafts.getScope();
    expect(drafts.snapshot(newScope).text).toBe(replacement??'');
    expect(commitManualMcpDraft(review,m,signal,drafts).ok).toBe(false);
    const fresh=prepareManualMcpDraft(m,signal,drafts);
    expect(commitManualMcpDraft(fresh,m,signal,drafts)).toEqual({ok:true,scope:newScope});
    expect(values.get(key)).toBe(replacement?replacement+'\n\n'+fresh.text:fresh.text);
    expect(values.get(otherKey)).toBe('Other session unchanged');
    expect(store.removeItem).not.toHaveBeenCalled();
  });

  it.each(['selection','revocation'] as const)('rechecks %s after reading the durable snapshot and before writing',change=>{
    const {drafts,store,values}=localDrafts(),m=manifest(),controller=new AbortController();
    const scope=drafts.getScope(),key=composerDraftKey(scope.owner)!,previous='Original selected draft';
    drafts.update(scope,previous);
    const review=prepareManualMcpDraft(m,controller.signal,drafts);
    store.setItem.mockClear();store.removeItem.mockClear();
    store.getItem.mockImplementationOnce(()=>{
      if(change==='selection'){
        drafts.selectOwner('session_2000000000000');drafts.selectOwner(scope.owner);
      }else controller.abort();
      return previous;
    });
    expect(commitManualMcpDraft(review,m,controller.signal,drafts).ok).toBe(false);
    expect(values.get(key)).toBe(previous);
    expect(store.setItem).not.toHaveBeenCalled();expect(store.removeItem).not.toHaveBeenCalled();
  });
  it('rechecks the exact current manual report at preparation and after the saved draft read before any write',()=>{
    const {drafts,store,values}=localDrafts(),m=manifest(),signal=new AbortController().signal;
    const scope=drafts.getScope(),key=composerDraftKey(scope.owner)!,previous='Original synthetic local draft';
    drafts.update(scope,previous);
    let current=true;
    const owns=()=>current;
    const review=prepareManualMcpDraft(m,signal,drafts,owns);
    store.setItem.mockClear();store.removeItem.mockClear();
    store.getItem.mockImplementationOnce(()=>{current=false;return previous;});
    expect(commitManualMcpDraft(review,m,signal,drafts)).toMatchObject({ok:false});
    expect(values.get(key)).toBe(previous);expect(drafts.snapshot(scope).text).toBe(previous);
    expect(store.setItem).not.toHaveBeenCalled();expect(store.removeItem).not.toHaveBeenCalled();
    expect(()=>prepareManualMcpDraft(m,signal,drafts,owns)).toThrow();
    current=true;
    expect(commitManualMcpDraft(review,m,signal,drafts).ok).toBe(false);
    const fresh=prepareManualMcpDraft(m,signal,drafts,owns);
    expect(commitManualMcpDraft(fresh,m,signal,drafts)).toEqual({ok:true,scope});
    expect(values.get(key)).toBe(previous+'\n\n'+fresh.text);
  });

});
