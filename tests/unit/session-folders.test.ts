import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSessionFolder, sanitizeSessionFolders, renameSessionFolder, moveSessionToFolder,
  removeSessionFolder, validFolderName, sessionIdsForFolder, sessionFolderMembership,
  MAX_SESSION_FOLDERS, MAX_SESSIONS_PER_FOLDER, SESSION_FOLDER_COLORS, type FolderId } from '../../src/lib/sessionFolders';
import { buildSessionSearch } from '../../src/lib/sessionPresentation';
import type { AgentSession } from '../../src/store/useAgentStore';
const green=SESSION_FOLDER_COLORS[2].value;
const purple=SESSION_FOLDER_COLORS[0].value;
const session=(id:string,title=id,tags:string[]=[]):AgentSession=>({id,title,tags,status:'idle',timestamp:1});
const fixture=[session('a','Alpha',['one']),session('b','Beta',['two']),session('c','Alpha other',['one','two'])];
const folder=(id:FolderId,name:string,sessionIds:string[]=[])=>({id,name,sessionIds,color:green});
const folders=[folder('folder_a','One',['a']),folder('folder_b','Two',['b'])];
const storageFixture=()=>{
  const values=new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)});
  return values;
};
afterEach(()=>{vi.unstubAllGlobals();vi.resetModules();});

describe('bounded local session folder metadata',()=>{
  it('starts empty and creates the first named folder with distinct exact IDs',()=>{
    expect(sanitizeSessionFolders(undefined,fixture)).toEqual([]);
    const result=createSessionFolder([],fixture,'  Study  ',green);
    expect(result.ok).toBe(true);
    if(result.ok===false)throw Error(result.error);
    expect(result.folders).toEqual([{id:result.folderId,name:'Study',color:green,sessionIds:[]}]);
    const duplicate=createSessionFolder(result.folders,fixture,'study',purple);
    expect(duplicate.ok).toBe(false);
    const other=createSessionFolder(result.folders,fixture,'Work',purple);
    expect(other.ok).toBe(true);
    if(other.ok)expect(other.folderId).not.toBe(result.folderId);
    expect(renameSessionFolder(result.folders,fixture,result.folderId!,'STUDY').ok).toBe(true);
    expect(validFolderName('   ').ok).toBe(false);
    expect(validFolderName('a\u202Eb').ok).toBe(false);
    expect(validFolderName('a\n').ok).toBe(false);
    expect(validFolderName('é'.repeat(61)).ok).toBe(false);
    expect(validFolderName('é'.repeat(60)).ok).toBe(true);
    expect(createSessionFolder([],fixture,'Study','#fff').ok).toBe(false);
  });

  it('restores allowlisted metadata only and excludes stale/duplicate/invalid IDs',()=>{
    const raw=[
      {...folder('folder_a','One',['a','a','missing','dup','b']),privateContent:'DO NOT SAVE'},
      folder('folder_a','Repeated ID',['c']),
      folder('folder_c','ONE',['c']),
      {...folder('folder_b','Two',['b','c']),color:'#invalid'},
      folder('folder_bad\n' as FolderId,'Invalid ID',['a']),
      folder('folder_control','Not\u202E valid',['a']),
      null,7,
    ];
    const recovered=sanitizeSessionFolders(raw,[...fixture,session('dup'),session('dup')]);
    expect(recovered).toEqual([
      folder('folder_a','One',['a','b']),
      {...folder('folder_b','Two',['c']),color:purple},
    ]);
    expect(JSON.stringify(recovered)).not.toContain('DO NOT SAVE');
    expect(sanitizeSessionFolders({folders:raw},fixture)).toEqual([]);
    expect(sanitizeSessionFolders([folder('folder_orphans','Orphans',['a','c'])],[])[0].sessionIds).toEqual([]);
  });

  it('rejects beyond explicit capacities without dropping an existing assignment',()=>{
    const maxFolders=Array.from({length:MAX_SESSION_FOLDERS},(_,i)=>folder(`folder_${i}`,'Folder '+i));
    expect(createSessionFolder(maxFolders,fixture,'Another',green).ok).toBe(false);
    expect(sanitizeSessionFolders([...maxFolders,folder('folder_extra','Extra')],fixture)).toHaveLength(MAX_SESSION_FOLDERS);
    const many=Array.from({length:MAX_SESSIONS_PER_FOLDER+1},(_,i)=>session('many_'+i));
    const allIds=many.map(item=>item.id);
    const full=folder('folder_full','Full',allIds.slice(0,MAX_SESSIONS_PER_FOLDER));
    const other=folder('folder_other','Other',[allIds.at(-1)!]);
    expect(moveSessionToFolder([full,other],many,allIds.at(-1)!,'folder_full').ok).toBe(false);
    expect(moveSessionToFolder([full,other],many,allIds[0],'folder_full').ok).toBe(true);
    expect(sanitizeSessionFolders([{...full,sessionIds:allIds}],many)[0].sessionIds).toHaveLength(MAX_SESSIONS_PER_FOLDER);
    expect(other.sessionIds).toEqual([allIds.at(-1)]);
  });

  it('moves by exact live ID once, unfiles safely, and preserves metadata when rejected',()=>{
    const moved=moveSessionToFolder(folders,fixture,'a','folder_b');
    expect(moved.ok).toBe(true);
    if(moved.ok===false)throw Error('Expected move');
    expect(moved.folders).toEqual([folder('folder_a','One',[]),folder('folder_b','Two',['b','a'])]);
    expect(sessionFolderMembership(moved.folders,'a')).toBe('folder_b');
    const repeated=moveSessionToFolder(moved.folders,fixture,'a','folder_b');
    expect(repeated).toEqual(moved);
    expect(moveSessionToFolder(moved.folders,fixture,'a','folder_gone').ok).toBe(false);
    expect(moveSessionToFolder(moved.folders,fixture,'unknown',null).ok).toBe(false);
    expect(moveSessionToFolder(moved.folders,[...fixture,session('a')],'a',null).ok).toBe(false);
    const unfiled=moveSessionToFolder(moved.folders,fixture,'a',null);
    expect(unfiled.ok).toBe(true);
    if(unfiled.ok)expect(sessionFolderMembership(unfiled.folders,'a')).toBeNull();
    expect(renameSessionFolder(folders,fixture,'folder_b','One').ok).toBe(false);
    expect(removeSessionFolder(folders,fixture,'folder_missing').ok).toBe(false);
    expect(folders[0].sessionIds).toEqual(['a']);
  });

  it('applies folder constraints to the same exact-tag and title search; stale selections do not show all',()=>{
    expect(sessionIdsForFolder(folders,fixture,'all')).toBeUndefined();
    expect(sessionIdsForFolder(folders,fixture,'unfiled')).toEqual(['c']);
    expect(sessionIdsForFolder(folders,fixture,'folder_missing')).toEqual([]);
    const group=(selection:FolderId|'all'|'unfiled',query='',tags:string[]=[])=>buildSessionSearch(fixture,query,{tags,sessionIds:sessionIdsForFolder(folders,fixture,selection)},1);
    expect(group('folder_a','alpha',['one']).grouped.flatMap(item=>item.sessions.map(value=>value.id))).toEqual(['a']);
    expect(group('folder_a','alpha',['two']).filteredCount).toBe(0);
    expect(group('unfiled','alpha',['one','two']).filteredCount).toBe(1);
    expect(group('folder_missing').filteredCount).toBe(0);
    expect(group('all').totalCount).toBe(3);
  });

  it('persists folders, removes metadata without deleting any session, and removes membership only after actual session delete',async()=>{
    const values=storageFixture();
    const {useAgentStore:agents}=await import('../../src/store/useAgentStore');
    const {useTranscriptStore:transcripts}=await import('../../src/store/useTranscriptStore');
    const {useWorkspaceIndexStore:index}=await import('../../src/store/useWorkspaceIndexStore');
    const {useTaskQueueStore:queue}=await import('../../src/store/useTaskQueueStore');
    const store=()=>agents.getState();
    store().addSession(fixture[0]);store().addSession(fixture[1]);
    transcripts.getState().addMessage('a',{id:'message',role:'user',content:'synthetic private transcript',timestamp:1});
    index.getState().upsertDocument({id:'session:a',source:'session',title:'Alpha',content:'synthetic index',sessionId:'a'});
    const task=queue.getState().enqueueTask({sessionId:'a',title:'Synthetic task',payload:'fixture'});
    const created=store().createFolder('Study',green);
    if(created.ok===false)throw Error(created.error);
    const id=created.folderId!;
    expect(store().moveSessionToFolder('a',id).ok).toBe(true);
    expect(store().moveSessionToFolder('b',id).ok).toBe(true);
    const saved=JSON.parse(values.get('manus-agent-store')!);
    expect(saved.state.sessionFolders).toEqual([{id,name:'Study',color:green,sessionIds:['a','b']}]);
    expect(JSON.stringify(saved.state.sessionFolders)).not.toContain('private transcript');
    agents.setState({sessionFolders:[]});
    values.set('manus-agent-store',JSON.stringify(saved));
    await agents.persist.rehydrate();
    expect(store().sessionFolders).toEqual(saved.state.sessionFolders);
    expect(store().renameFolder(id,'Study area').ok).toBe(true);
    expect(store().deleteSession('a')).toBe('busy');
    expect(sessionFolderMembership(store().sessionFolders,'a')).toBe(id);
    const copies=store().copySessionLabels('a');
    expect(sessionFolderMembership(store().sessionFolders,copies!)).toBeNull();
    const before=JSON.stringify({sessions:store().sessions,transcripts:transcripts.getState().messagesBySession,index:index.getState().documents,tasks:queue.getState().tasks});
    expect(store().removeFolder(id).ok).toBe(true);
    const after=JSON.stringify({sessions:store().sessions,transcripts:transcripts.getState().messagesBySession,index:index.getState().documents,tasks:queue.getState().tasks});
    expect(after).toBe(before);
    expect(store().sessionFolders).toEqual([]);
    expect(JSON.parse(values.get('manus-agent-store')!).state.sessionFolders).toEqual([]);
    const newFolder=store().createFolder('Saved',purple);
    if(newFolder.ok===false)throw Error(newFolder.error);
    expect(store().moveSessionToFolder('a',newFolder.folderId!).ok).toBe(true);
    expect(store().moveSessionToFolder('b',newFolder.folderId!).ok).toBe(true);
    queue.getState().cancelTask(task);
    expect(store().deleteSession('a')).toBe('deleted');
    expect(store().sessionFolders[0].sessionIds).toEqual(['b']);
    expect(store().sessions.some(item=>item.id==='b')).toBe(true);
  });
});
