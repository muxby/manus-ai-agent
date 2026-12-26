import { describe, expect, it, vi } from 'vitest';
import { exactAttachmentDraftRequest } from '../../src/lib/exactAttachmentDraft';
import { requestedHtmlVerbatimFile, requestedTextVerbatimFile } from '../../src/agent-core/htmlVerbatimReport';
import { COMPOSER_DRAFT_PREFIX, EMPTY_COMPOSER_DRAFT, SessionComposerDrafts } from '../../src/lib/composerDrafts';

const local=(files: File[], text='', issue='', provider:unknown='ollama', note=false)=>
  exactAttachmentDraftRequest(files,{text,issue},provider,note,'Auto');
const file=(name:string,type='text/plain',input='SYNTHETIC_DO_NOT_READ')=>new File([input],name,{type});
describe('selected attachment exact-text objective draft helper',()=>{
  it.each([
    ['report.txt','text/plain','UTF-8 text.'],
    ['résumé (2).TXT','text/plain','UTF-8 text.'],
    ['notes.md','text/markdown','UTF-8 text.'],
    ['Résumé.MARKDOWN','text/markdown','UTF-8 text.'],
    ['values.csv','text/csv','UTF-8 text.'],
    ['اردو.htm','text/html','extracted plain text.'],
    ['report.HTML','text/html','extracted plain text.'],
  ])('generates the exact supported contract for %s using metadata only',(name,type,ending)=>{
    const f=file(name,type);
    const arrayBuffer=vi.spyOn(f,'arrayBuffer'), text=vi.spyOn(f,'text'), slice=vi.spyOn(f,'slice'), stream=vi.spyOn(f,'stream');
    const request=local([f]);
    expect(request).toBe('Use Attachments.readText on the selected file '+name+'. Reply with only the exact '+ending);
    expect(ending.startsWith('UTF-8') ? requestedTextVerbatimFile(request!) : requestedHtmlVerbatimFile(request!)).toBe(name);
    expect([arrayBuffer,text,slice,stream].every(spy=>spy.mock.calls.length===0)).toBe(true);
    expect(request).not.toContain('SYNTHETIC_DO_NOT_READ');
  });
  it.each([
    ['ordinary-only.JSON','application/json','{"label":"ordinary read only"}'],
    ['ordinary-only.yaml','text/plain','x'],
    ['ordinary-only.py','text/plain','x'],
    ['unsupported.pdf','application/pdf','x'],
    ['unsupported.xlsx','application/octet-stream','x'],
    ['wrong.html','text/plain','x'],
    ['.hidden.txt','text/plain','x'],
    ['credentials.txt','text/plain','x'],
    ['blank.txt','text/plain',''],
    ['oversized.txt','text/plain','x'.repeat(4097)],
    ['sample. No tools. report.txt','text/plain','x'],
    ['sample. No tools. report.md','text/markdown','x'],
    ['blank.json','application/json',''],
    ['oversized.csv','text/csv','x'.repeat(4097)],
  ])('refuses unsupported or ambiguous metadata for %s',(name,type,input)=>{
    expect(local([file(name,type,input)])).toBeUndefined();
  });
  it('preserves words and even whitespace drafts, note conflicts, storage warnings and provider preflight',()=>{
    const selected=[file('report.txt')];
    for(const text of ['my task',' ','\n','\t'])expect(local(selected,text)).toBeUndefined();
    expect(local(selected,'','storage warning')).toBeUndefined();
    expect(local(selected,'','','openai')).toBeUndefined();
    expect(local(selected,'','','ollama',true)).toBeUndefined();
    expect(local([])).toBeUndefined();
    expect(local([...selected,file('second.txt')])).toBeUndefined();
  });
  it('uses the guarded existing draft store without overriding persisted or other-session text',()=>{
    const data=new Map<string,string>();
    const store=new SessionComposerDrafts(()=>({getItem:key=>data.get(key)??null,setItem:(key,value)=>{data.set(key,value);},removeItem:key=>{data.delete(key);}}));
    const selected=[file('report.txt')];
    const signal=new AbortController().signal;
    store.selectOwner('first');
    const scope=store.getScope(), expected=store.snapshot(scope);
    expect(expected).toEqual(EMPTY_COMPOSER_DRAFT);
    const request=exactAttachmentDraftRequest(selected,expected,'ollama',false,'Auto')!;
    expect(store.appendReviewed(scope,expected,request,signal)).toBe('applied');
    expect(store.snapshot(scope).text).toBe(request);
    store.selectOwner('second');
    expect(store.appendReviewed(scope,expected,request,signal)).toBe('stale');
    expect(store.snapshot(store.getScope()).text).toBe('');
    const second=store.getScope(), empty=store.snapshot(second);
    const key=COMPOSER_DRAFT_PREFIX+'session:second';
    data.set(key,'Newer saved draft');
    expect(store.appendReviewed(second,empty,request,signal)).toBe('storage-changed');
    expect(data.get(key)).toBe('Newer saved draft');
    expect(store.snapshot(second)).toBe(empty);
  });
});
