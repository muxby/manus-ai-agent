import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(()=>{
  const values=new Map<string,string>();
  vi.stubGlobal('localStorage',{
    getItem:(key:string)=>values.get(key)??null,
    setItem:(key:string,value:string)=>{values.set(key,value);},
    removeItem:(key:string)=>{values.delete(key);},
  });
});

import { buildSessionSearch, emptyCopyTitle, scopedLegacySessionSnapshot, sessionDateGroup,
  sessionTagOptions, validateSessionTitle, visibleSessionTitle } from '../../src/lib/sessionPresentation';
import { useAgentStore, type AgentSession } from '../../src/store/useAgentStore';
import { useTranscriptStore } from '../../src/store/useTranscriptStore';
import { useWorkspaceIndexStore } from '../../src/store/useWorkspaceIndexStore';
import { useTaskQueueStore } from '../../src/store/useTaskQueueStore';

const now=new Date(2026,0,15,12).getTime();
const session=(id:string,title:string,tags:string[]=[],props:Partial<AgentSession>={}):AgentSession=>({
  id,title,tags,status:'idle',timestamp:now,...props,
});
const first=session('s1','Café networking',['Research','Coding'],{favorite:true});
const second=session('s2','Network code',['research']);
const third=session('s3','Research notes',['Research Lab','Coding'],{status:'completed'});
const resultIds=(...args:Parameters<typeof buildSessionSearch>)=>buildSessionSearch(...args).grouped.flatMap(g=>g.sessions.map(s=>s.id));
beforeEach(()=>{
  useAgentStore.setState({sessions:[],currentSessionId:null});
  useWorkspaceIndexStore.setState({documents:[]});
  useTranscriptStore.setState({messagesBySession:{},eventsBySession:{},summariesBySession:{}});
  useTaskQueueStore.setState({tasks:[]});
});
afterAll(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});

describe('local session title/tag metadata and exact identity',()=>{
  it('validates bounded Unicode labels without control or ambiguous formatting',()=>{
    expect(validateSessionTitle('  دفتر  ')).toEqual({ok:true,title:'دفتر'});
    expect(validateSessionTitle('🌿'.repeat(30)).ok).toBe(true);
    for(const title of ['', '   ','\nTitle','Title\tlabel','Title\u202e','Title\u200b','\uD800','a'.repeat(121),'🌿'.repeat(31),42]){
      expect(validateSessionTitle(title).ok).toBe(false);
    }
    const copy=emptyCopyTitle('🌿'.repeat(100));
    expect(copy.endsWith(' (empty copy)')).toBe(true);
    expect(validateSessionTitle(copy).ok).toBe(true);
    expect(new TextEncoder().encode(copy).length).toBeLessThanOrEqual(120);
    expect(emptyCopyTitle('Bad\u202e label')).toBe('New Session (empty copy)');
  });

  it('filters exact tags independently of the multi-term title/tag text query',()=>{
    const sessions=[first,second,third];
    expect(resultIds(sessions,'network coding',{},now)).toEqual(['s1']);
    expect(resultIds(sessions,'Cafe\u0301',{},now)).toEqual(['s1']);
    expect(resultIds(sessions,'coding',{tags:['Research']},now)).toEqual(['s1']);
    expect(resultIds(sessions,'',{tags:['research','CODING']},now)).toEqual(['s1']);
    expect(resultIds(sessions,'',{tags:['code']},now)).toEqual([]);
    expect(resultIds(sessions,'',{tags:['Research Lab','Coding']},now)).toEqual(['s3']);
    expect(resultIds(sessions,'',{tags:['Research'],status:'completed'},now)).toEqual([]);
    expect(resultIds(sessions,'',{favoriteOnly:true},now)).toEqual(['s1']);
    // The sidebar cannot search hidden transcript/data fields, even if such
    // a property happens to be present on a malformed stored session.
    const withHidden={...first,privateText:'SYNTHETIC PRIVATE BODY'};
    expect(resultIds([withHidden],'synthetic',{},now)).toEqual([]);
    const empty=buildSessionSearch(sessions,'',{tags:['Missing']},now);
    expect(empty).toEqual({grouped:[],filteredCount:0,totalCount:3});
  });

  it('derives case-insensitive exact tags with one count per session and deterministic labels',()=>{
    const options=sessionTagOptions([{...first,tags:['Research','research','Coding','', 'bad\u202e']},second,third]);
    expect(options).toEqual([
      {key:'coding',label:'Coding',count:2},
      {key:'research',label:'Research',count:2},
      {key:'research lab',label:'Research Lab',count:1},
    ]);
    expect(sessionTagOptions([third,second,first])).toEqual(options);
  });

  it('groups local calendar days, handles invalid or future timestamps and stable ties',()=>{
    const y=new Date(2026,0,14,23).getTime(),seven=new Date(2026,0,8,0).getTime();
    const eight=new Date(2026,0,7,23).getTime(),future=new Date(2026,0,16,0).getTime();
    expect(sessionDateGroup(now,now)).toBe('Today');
    expect(sessionDateGroup(y,now)).toBe('Yesterday');
    expect(sessionDateGroup(seven,now)).toBe('Last 7 Days');
    expect(sessionDateGroup(eight,now)).toBe('Older');
    expect(sessionDateGroup(future,now)).toBe('Other dates');
    expect(sessionDateGroup(NaN,now)).toBe('Other dates');
    const grouped=buildSessionSearch([
      session('z','Today Z'),session('a','Today A'),session('y','Yesterday',[],{timestamp:y}),
      session('7','Seven',[],{timestamp:seven}),session('8','Eight',[],{timestamp:eight}),
      session('f','Future',[],{timestamp:future}),
    ],'',{},now).grouped;
    expect(grouped.map(g=>[g.label,g.sessions.map(s=>s.id)])).toEqual([
      ['Today',['a','z']],['Yesterday',['y']],['Last 7 Days',['7']],['Older',['8']],['Other dates',['f']],
    ]);
  });

  it('never shows a legacy result from a different selected session and prioritizes the local title',()=>{
    const snapshot={owner:'s1',session:{id:'s1',title:'Old title'},messages:[
      {session_id:'s1',content:'selected text'},{session_id:'s2',content:'unrelated private text'},
    ]};
    expect(scopedLegacySessionSnapshot('s2',snapshot)).toEqual({session:null,messages:[]});
    expect(scopedLegacySessionSnapshot('s1',snapshot)).toEqual({session:snapshot.session,messages:[snapshot.messages[0]]});
    expect(scopedLegacySessionSnapshot('s1',{...snapshot,session:{id:'s2',title:'Wrong'}}).session).toBeNull();
    expect(visibleSessionTitle('s1',{id:'s1',title:'Renamed locally'},snapshot.session)).toBe('Renamed locally');
    expect(visibleSessionTitle('s2',undefined,snapshot.session)).toBe('New Session');
    expect(visibleSessionTitle('s1',undefined,snapshot.session)).toBe('Old title');
    expect(visibleSessionTitle('s1',{id:'s1',title:''},snapshot.session)).toBe('New Session');
  });

  it('renames only the exact saved session plus its exact index label without touching chat, timestamps or notes',()=>{
    useAgentStore.setState({sessions:[first,second],currentSessionId:first.id});
    const index=useWorkspaceIndexStore.getState();
    index.upsertDocument({id:'session:s1',source:'session',sessionId:'s1',title:first.title,content:'FIRST BODY'});
    index.upsertDocument({id:'session:s2',source:'session',sessionId:'s2',title:second.title,content:'SECOND BODY'});
    const noteId=index.saveMemoryNote('Private note','Private note content');
    const beforeNote=index.documents.find(d=>d.id===noteId)??useWorkspaceIndexStore.getState().documents.find(d=>d.id===noteId);
    const messages={s1:[{id:'m',role:'user' as const,content:'original visible message',timestamp:now}]};
    useTranscriptStore.setState({messagesBySession:messages});
    const store=useAgentStore.getState();
    expect(store.renameSession('missing','Not a real session').ok).toBe(false);
    expect(store.renameSession(first.id,'bad\u202e').ok).toBe(false);
    expect(store.renameSession(first.id,'  Renamed café  ')).toEqual({ok:true,title:'Renamed café'});
    expect(useAgentStore.getState().sessions).toEqual([{...first,title:'Renamed café'},second]);
    expect(useTranscriptStore.getState().messagesBySession).toEqual(messages);
    const docs=useWorkspaceIndexStore.getState().documents;
    expect(docs.find(d=>d.id==='session:s1')).toMatchObject({title:'Renamed café',content:'FIRST BODY',sessionId:'s1'});
    expect(docs.find(d=>d.id==='session:s2')).toMatchObject({title:second.title,content:'SECOND BODY'});
    expect(docs.find(d=>d.id===noteId)).toEqual(beforeNote);
    const persisted=JSON.parse(localStorage.getItem('manus-agent-store')!);
    expect(persisted.state.sessions.find((s:AgentSession)=>s.id===first.id)?.title).toBe('Renamed café');
    // A malformed legacy index identity must not overwrite a note or another session.
    useWorkspaceIndexStore.setState({documents:[{id:'session:s1',source:'memory',title:'do not edit',content:'note',updatedAt:1}]});
    expect(store.renameSession(first.id,'Again').ok).toBe(true);
    expect(useWorkspaceIndexStore.getState().documents[0].title).toBe('do not edit');
  });

  it('copies only current title/tags to distinct empty session IDs, never transcript, tasks or index',()=>{
    const source={...first,id:`session_${now}`};
    useAgentStore.setState({sessions:[source],currentSessionId:source.id});
    const messages={[source.id]:[{id:'m',role:'user' as const,content:'not copied',timestamp:now}]};
    useTranscriptStore.setState({messagesBySession:messages});
    useTaskQueueStore.getState().enqueueTask({sessionId:source.id,title:'not copied',payload:'not copied'});
    useWorkspaceIndexStore.getState().upsertDocument({id:'session:'+source.id,source:'session',sessionId:source.id,title:source.title,content:'not copied'});
    vi.spyOn(Date,'now').mockReturnValue(now);
    try{
      const a=useAgentStore.getState().copySessionLabels(source.id);
      const b=useAgentStore.getState().copySessionLabels(source.id);
      expect(a).toBe(`session_${now+1}`);expect(b).toBe(`session_${now+2}`);
      const sessions=useAgentStore.getState().sessions;
      for(const id of [a,b]) {
        const copy=sessions.find(row=>row.id===id)!;
        expect(copy).toMatchObject({title:source.title+' (empty copy)',status:'idle',tags:source.tags,favorite:false});
        expect(copy.tags).not.toBe(source.tags);
        expect(useTranscriptStore.getState().messagesBySession[id!]).toBeUndefined();
        expect(useTaskQueueStore.getState().tasks.some(t=>t.sessionId===id)).toBe(false);
        expect(useWorkspaceIndexStore.getState().documents.some(d=>d.sessionId===id)).toBe(false);
      }
      expect(useTranscriptStore.getState().messagesBySession).toEqual(messages);
      expect(sessions.find(row=>row.id===source.id)).toEqual(source);
      expect(useAgentStore.getState().copySessionLabels('missing')).toBeUndefined();
    }finally{vi.restoreAllMocks();}
  });
});
