import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
vi.hoisted(()=>{
  const storage=new Map<string,string>();
  vi.stubGlobal('localStorage',{
    getItem:(key:string)=>storage.get(key)??null,
    setItem:(key:string,value:string)=>{storage.set(key,value);},
    removeItem:(key:string)=>{storage.delete(key);},
  });
});
import { composerDrafts } from '../../src/lib/composerDrafts';
import { captureCurrentTranscript, copyScopedText, ownsWorkspaceCopy } from '../../src/lib/scopedTranscriptActions';
import { transcriptText } from '../../src/lib/sessionTranscriptExport';
import { useAgentStore, type AgentSession } from '../../src/store/useAgentStore';
import { useTranscriptStore, type TranscriptMessage } from '../../src/store/useTranscriptStore';

const a:AgentSession={id:'copy-a',title:'Selected A',status:'idle',timestamp:1};
const b:AgentSession={id:'copy-b',title:'Selected B',status:'idle',timestamp:2};
const fileResult='VISIBLE_FILE_RESULT_FIXTURE',noteResult='VISIBLE_NOTE_RESULT_FIXTURE';
const other='OTHER_SESSION_FIXTURE';
const row=(id:string,role:TranscriptMessage['role'],content:string,n:number,extra:object={}):TranscriptMessage=>
  ({id,role,content,timestamp:n,source:'agent',...extra});
beforeEach(()=>{
  useAgentStore.setState({sessions:[a,b],currentSessionId:a.id,view:'workspace'});
  useTranscriptStore.setState({
    messagesBySession:{
      [a.id]:[
        row('a-user','user','Read the selected synthetic file.',1),
        row('a-file','assistant',fileResult,2,{privateFileTask:true,hiddenSource:'HIDDEN_FILE_FIXTURE'}),
        row('a-note','assistant',noteResult,3,{privateNoteTask:true,hiddenSource:'HIDDEN_NOTE_FIXTURE'}),
        row('diagnostic','system','HIDDEN_SYSTEM_FIXTURE',4),
      ],
      [b.id]:[row('b','assistant',other,1)],
    },
    eventsBySession:{},summariesBySession:{[a.id]:'HIDDEN_SUMMARY_FIXTURE'},
  });
});
afterAll(()=>{
  useAgentStore.setState({sessions:[],currentSessionId:null});
  useTranscriptStore.setState({messagesBySession:{},eventsBySession:{},summariesBySession:{}});
  vi.unstubAllGlobals();
});
function pendingWrite(){
  let reject!:(e:Error)=>void,resolve!:()=>void;
  const writes:string[]=[];
  const write=vi.fn((text:string)=>{
    writes.push(text);
    return new Promise<void>((ok,fail)=>{resolve=ok;reject=fail;});
  });
  const fallback=vi.fn(()=>true);
  return {write,fallback,writes,reject:()=>reject(Error('Synthetic rejected clipboard write')),resolve:()=>resolve()};
}
describe('explicit current-session transcript transfer',()=>{
  it('takes a live exact selected snapshot, including visible approved answers and no hidden or unrelated data',()=>{
    const scope=composerDrafts.getScope();
    const selected=captureCurrentTranscript(scope,a.id)!;
    expect(selected.isCurrent()).toBe(true);
    expect(ownsWorkspaceCopy(scope)).toBe(true);
    const json=transcriptText(selected.data,'json');
    expect(json).toContain(fileResult);expect(json).toContain(noteResult);
    expect(json).not.toMatch(/HIDDEN_|OTHER_SESSION_FIXTURE|privateNoteTask|privateFileTask/);
    expect(Object.keys(JSON.parse(json))).toEqual(['format','session','messages']);
    expect(captureCurrentTranscript(scope,b.id)).toBeUndefined();
    useAgentStore.getState().setCurrentSession(b.id);
    expect(selected.isCurrent()).toBe(false);
    expect(captureCurrentTranscript(scope,a.id)).toBeUndefined();
    const current=captureCurrentTranscript(composerDrafts.getScope(),b.id)!;
    expect(transcriptText(current.data,'json')).toContain(other);
    expect(transcriptText(current.data,'json')).not.toMatch(/VISIBLE_FILE|VISIBLE_NOTE/);
    useAgentStore.getState().setCurrentSession(a.id);
    expect(selected.isCurrent()).toBe(false);
    expect(captureCurrentTranscript(composerDrafts.getScope(),a.id)?.isCurrent()).toBe(true);
  });

  it('never falls back to a new clipboard write after A to B to A while the first write rejects',async()=>{
    const A=captureCurrentTranscript(composerDrafts.getScope(),a.id)!;
    const transport=pendingWrite();
    const copy=copyScopedText(transcriptText(A.data,'markdown'),A.isCurrent,transport);
    expect(transport.write).toHaveBeenCalledOnce();
    useAgentStore.getState().setCurrentSession(b.id);
    useAgentStore.getState().setCurrentSession(a.id);
    transport.reject();
    await expect(copy).resolves.toBe('stale');
    expect(transport.fallback).not.toHaveBeenCalled();
    expect(transport.writes[0]).toContain(fileResult);
    expect(transport.writes[0]).not.toContain(other);
  });

  it('does not report a delayed already-started successful write as a success for a different session',async()=>{
    const A=captureCurrentTranscript(composerDrafts.getScope(),a.id)!;
    const transport=pendingWrite();
    const copy=copyScopedText(transcriptText(A.data,'markdown'),A.isCurrent,transport);
    useAgentStore.getState().setCurrentSession(b.id);
    transport.resolve();
    await expect(copy).resolves.toBe('stale');
    expect(transport.write).toHaveBeenCalledOnce();expect(transport.fallback).not.toHaveBeenCalled();
  });

  it('rejects deleted, duplicate, stale or non-workspace owners before a new transfer',async()=>{
    const old=captureCurrentTranscript(composerDrafts.getScope(),a.id)!;
    const transport=pendingWrite();
    useAgentStore.setState({sessions:[b],currentSessionId:b.id});
    expect(old.isCurrent()).toBe(false);
    await expect(copyScopedText('previous',old.isCurrent,transport)).resolves.toBe('stale');
    expect(transport.write).not.toHaveBeenCalled();expect(transport.fallback).not.toHaveBeenCalled();
    useAgentStore.setState({sessions:[a,a,b],currentSessionId:a.id});
    expect(captureCurrentTranscript(composerDrafts.getScope(),a.id)).toBeUndefined();
    useAgentStore.setState({sessions:[a,b],currentSessionId:a.id,view:'settings'});
    expect(captureCurrentTranscript(composerDrafts.getScope(),a.id)).toBeUndefined();
  });

  it('honors a still-current explicit fallback and its actual result, not false success',async()=>{
    const selected=captureCurrentTranscript(composerDrafts.getScope(),a.id)!;
    const write=vi.fn(async()=>{throw Error('Synthetic unavailable writer');});
    const text=transcriptText(selected.data,'markdown');
    const fallback=vi.fn((_text:string,current:()=>boolean)=>current());
    await expect(copyScopedText(text,selected.isCurrent,{write,fallback})).resolves.toBe('copied');
    expect(fallback).toHaveBeenCalledExactlyOnceWith(text,expect.any(Function));
    await expect(copyScopedText(text,selected.isCurrent,{write,fallback:()=>false})).resolves.toBe('failed');
    await expect(copyScopedText(text,selected.isCurrent,{write,fallback:()=>{throw Error('unavailable');}})).resolves.toBe('failed');
    await expect(copyScopedText(text,()=>{throw Error('stale');},{write,fallback})).resolves.toBe('stale');
  });
});
