


import { create } from 'zustand';
import { composerDrafts, uniqueDraftOwner, type ComposerDraftScope } from '../lib/composerDrafts';
import { createJSONStorage, persist } from 'zustand/middleware';
import { revokeSessionAttachments } from '../tools/attachments';
import { revokeWorkspace } from '../tools/workspace';
import { disconnectOutputFolder, retireOutputFolderUnless } from '../tools/workspace/output';
import { sessionHasPendingTasks, useTaskQueueStore } from './useTaskQueueStore';
import { useTranscriptStore } from './useTranscriptStore';
import { useWorkspaceIndexStore } from './useWorkspaceIndexStore';
import { emptyCopyTitle, validateSessionTitle, type RenameSessionResult } from '../lib/sessionPresentation';
import { createSessionFolder, renameSessionFolder, removeSessionFolder, moveSessionToFolder, sanitizeSessionFolders,
  type SessionFolder, type FolderId, type FolderResult, type FolderColor } from '../lib/sessionFolders';

export interface AgentSession {
  id: string;
  title: string;
  status: 'idle' | 'running' | 'completed' | 'failed';
  timestamp: number;
  tags?: string[];
  favorite?: boolean;
}

// A selected native output belongs to the lifetime of one unique session,
// not merely its string ID. Ordinary store-owned edits preserve the token;
// a new/replaced record does not inherit it from copied enumerable data.
const outputOwnerEpochs=new WeakMap<AgentSession,object>();
function outputOwnerEpoch(record:AgentSession):object{
  let token=outputOwnerEpochs.get(record);
  if(!token){token=Object.freeze({});outputOwnerEpochs.set(record,token);}
  return token;
}
export function uniqueOutputOwnerRecord(sessions:readonly AgentSession[],id:string):AgentSession|undefined{
  if(!Array.isArray(sessions)||!id)return;
  const matches=sessions.filter(record=>record?.id===id);
  return matches.length===1?matches[0]:undefined;
}
export function outputSessionOwner(sessions:readonly AgentSession[],id:string):object|undefined{
  const record=uniqueOutputOwnerRecord(sessions,id);
  return record?outputOwnerEpoch(record):undefined;
}
function inheritOutputOwner(record:AgentSession,next:AgentSession):AgentSession{
  if(record.id===next.id)outputOwnerEpochs.set(next,outputOwnerEpoch(record));
  return next;
}

interface AgentState {
  view: 'workspace' | 'settings' | 'plugins' | 'workflows' | 'history' | 'onboarding';
  // Explicit, ephemeral entry from the current composer; never restored from disk.
  settingsEntry: Readonly<{category:'models';scope:ComposerDraftScope}>|null;
  openModelSettings: (scope:ComposerDraftScope)=>void;
  sessions: AgentSession[];
  sessionFolders: SessionFolder[];
  currentSessionId: string | null;
  status: 'idle' | 'thinking' | 'acting' | 'waiting';
  setView: (view: 'workspace' | 'settings' | 'plugins' | 'workflows' | 'history' | 'onboarding') => void;
  addSession: (session: AgentSession) => void;
  updateSession: (id: string, updates: Partial<AgentSession>) => void;
  renameSession: (id:string,title:string) => RenameSessionResult;
  copySessionLabels: (id:string) => string | undefined;
  updateSessionTags: (id: string, tags: string[]) => void;
  toggleSessionFavorite: (id: string) => void;
  deleteSession: (id: string) => 'deleted' | 'busy' | 'missing';
  setCurrentSession: (id: string) => void;
  updateStatus: (status: AgentState['status']) => void;
  createFolder: (name:string,color:FolderColor)=>FolderResult;
  renameFolder: (id:FolderId,name:string)=>FolderResult;
  removeFolder: (id:FolderId)=>FolderResult;
  moveSessionToFolder: (sessionId:string,folderId:FolderId|null)=>FolderResult;
}

export const useAgentStore = create<AgentState>()(
  persist(
    (set, get) => ({
      view: 'workspace',
      settingsEntry:null,
      sessions: [],
      sessionFolders: [],
      currentSessionId: null,
      status: 'idle',
      setView: (view) => set({ view,settingsEntry:null }),
      openModelSettings: scope=>{
        const state=get();
        if(state.view!=='workspace'||!composerDrafts.isCurrent(scope)||
          scope.owner!==uniqueDraftOwner(state.currentSessionId,state.sessions)||
          get()!==state||!composerDrafts.isCurrent(scope))return;
        set({view:'settings',settingsEntry:Object.freeze({category:'models',scope})});
      },
      addSession: (session) => set(state => {
        const sessions=[session,...state.sessions];
        return {sessions,sessionFolders:sanitizeSessionFolders(state.sessionFolders,sessions)};
      }),
      updateSession: (id, updates) => set(state => {
        const sessions=state.sessions.map(s => s.id === id ? inheritOutputOwner(s,{...s,...updates}):s);
        return {sessions,sessionFolders:updates.id===undefined?state.sessionFolders:sanitizeSessionFolders(state.sessionFolders,sessions)};
      }),
      renameSession: (id,value) => {
        const result=validateSessionTitle(value);
        if(!result.ok)return result;
        const matches=get().sessions.filter(session=>session.id===id);
        if(matches.length!==1)return {ok:false,error:'The selected session is no longer uniquely available. Close this dialog and select a session again.'};
        set(state=>({sessions:state.sessions.map(session=>session.id===id?inheritOutputOwner(session,{...session,title:result.title}):session)}));
        // Update only the exact existing session index record, including
        // when WorkspaceCanvas is not mounted. Never edit a note/file record.
        const index=useWorkspaceIndexStore.getState();
        const doc=index.documents.find(item=>item.id===`session:${id}`&&item.source==='session'&&item.sessionId===id);
        if(doc&&doc.title!==result.title){
          const {updatedAt:_,...fields}=doc;
          index.upsertDocument({...fields,title:result.title});
        }
        return result;
      },
      copySessionLabels: id => {
        const all=get().sessions;
        const matches=all.filter(session=>session.id===id);
        if(matches.length!==1)return;
        const source=matches[0],now=Date.now();
        // Same-millisecond copies still get distinct existing-format IDs.
        let suffix=now;
        const occupied=new Set(all.map(session=>session.id));
        while(occupied.has(`session_${suffix}`))suffix++;
        const newId=`session_${suffix}`;
        set(state=>({sessions:[{
          id:newId,title:emptyCopyTitle(source.title),status:'idle',timestamp:now,
          tags:Array.isArray(source.tags)?[...source.tags]:undefined,favorite:false,
        },...state.sessions]}));
        return newId;
      },
      updateSessionTags: (id, tags) => set((state) => ({
        sessions: state.sessions.map(s => s.id === id ? inheritOutputOwner(s,{ ...s, tags }) : s)
      })),
      toggleSessionFavorite: (id) => set((state) => ({
        sessions: state.sessions.map(s => s.id === id ? inheritOutputOwner(s,{ ...s, favorite: !s.favorite }) : s)
      })),
      deleteSession: (id) => {
        const targets=get().sessions.filter(session=>session.id===id);
        if(targets.length!==1)return 'missing';
        const target=targets[0];
        const queue = useTaskQueueStore.getState();
        if (target.status === 'running' || sessionHasPendingTasks(queue.tasks, id)) return 'busy';
        composerDrafts.removeSession(id);
        useTranscriptStore.getState().clearSessionTranscript(id);
        useWorkspaceIndexStore.getState().removeDocument(`session:${id}`);
        queue.clearSessionTasks(id);
        revokeSessionAttachments(id);
        revokeWorkspace(id);
        void disconnectOutputFolder(id).catch(() => { /* native selection also ends when the app exits */ });
        set(state => {
          const sessions=state.sessions.filter(s=>s.id!==id);
          return {sessions,sessionFolders:sanitizeSessionFolders(state.sessionFolders,sessions),
            currentSessionId:state.currentSessionId===id?null:state.currentSessionId};
        });
        return 'deleted';
      },
      setCurrentSession: (id) => set({ currentSessionId: id }),
      updateStatus: (status) => set({ status: status }),
      createFolder: (name,color)=>{
        const {sessionFolders,sessions}=get(),result=createSessionFolder(sessionFolders,sessions,name,color);
        if(result.ok)set({sessionFolders:result.folders});
        return result;
      },
      renameFolder: (id,name)=>{
        const {sessionFolders,sessions}=get(),result=renameSessionFolder(sessionFolders,sessions,id,name);
        if(result.ok)set({sessionFolders:result.folders});
        return result;
      },
      removeFolder: id=>{
        const {sessionFolders,sessions}=get(),result=removeSessionFolder(sessionFolders,sessions,id);
        if(result.ok)set({sessionFolders:result.folders});
        return result;
      },
      moveSessionToFolder: (sessionId,folderId)=>{
        const {sessionFolders,sessions}=get(),result=moveSessionToFolder(sessionFolders,sessions,sessionId,folderId);
        if(result.ok)set({sessionFolders:result.folders});
        return result;
      },
    }),
    {
      name: 'manus-agent-store',
      storage: createJSONStorage(() => localStorage),
      merge: (saved, current) => {
        const previous = saved as Partial<AgentState> | undefined;
        const sessions=(Array.isArray(previous?.sessions)?previous.sessions:current.sessions)
          .map(session=>session.status==='running'?{...session,status:'failed' as const}:session);
        return {
          ...current,
          sessions,sessionFolders:sanitizeSessionFolders(previous?.sessionFolders,sessions),
          currentSessionId: typeof previous?.currentSessionId === 'string' ? previous.currentSessionId : null,
        };
      },
      partialize: (state) => ({
        sessions: state.sessions,
        sessionFolders: sanitizeSessionFolders(state.sessionFolders,state.sessions),
        currentSessionId: state.currentSessionId,
      }),
    }
  )
);

// A native output chooser begun with no session may adopt one freshly
// minted session atomically. Never add or select another owner from a
// delayed picker whose original unsent draft has already changed.
export function adoptOutputSession(record:AgentSession,scope:ComposerDraftScope,stillCurrent:()=>boolean):boolean{
  let accepted=false;
  useAgentStore.setState(state=>{
    if(!stillCurrent()||useAgentStore.getState()!==state||state.view!=='workspace'||state.currentSessionId!==null||
      scope.owner!==null||!composerDrafts.isCurrent(scope)||state.sessions.some(item=>item.id===record.id))return state;
    const sessions=[record,...state.sessions],sessionFolders=sanitizeSessionFolders(state.sessionFolders,sessions);
    if(!stillCurrent()||useAgentStore.getState()!==state||!composerDrafts.isCurrent(scope))return state;
    accepted=true;
    return {sessions,sessionFolders,currentSessionId:record.id};
  });
  return accepted;
}

// Draft selection follows the actual local session synchronously, including
// a task queue selecting a different session before React renders.
const syncComposerDraftOwner=()=>{const state=useAgentStore.getState();composerDrafts.selectOwner(uniqueDraftOwner(state.currentSessionId,state.sessions));};
syncComposerDraftOwner();
useAgentStore.subscribe(syncComposerDraftOwner);
// Check both delivered snapshots, not just a later restored same-ID state.
// Native revocation is exact; local access disappears synchronously.
useAgentStore.subscribe((next,previous)=>{
  retireOutputFolderUnless((sessionId,epoch)=>outputSessionOwner(next.sessions,sessionId)===epoch&&
    outputSessionOwner(previous.sessions,sessionId)===epoch);
});
