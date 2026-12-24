import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Folder, FolderOpen, Plus, Edit3, Trash2, FolderInput } from 'lucide-react';
import { useAgentStore } from '../../store/useAgentStore';
import { MAX_SESSION_FOLDERS, SESSION_FOLDER_COLORS, validFolderName, sessionFolderMembership,
  uniqueLiveSessionIds, type FolderColor, type FolderSelection, type SessionFolder } from '../../lib/sessionFolders';
import { ConfirmDialog, PromptDialog } from '../ui/SessionDialogs';

interface SessionFoldersProps {
  selection:FolderSelection;
  onSelect:(selection:FolderSelection)=>void;
}
const folderButton=(selected:boolean)=>`flex items-center gap-2 min-w-0 w-full rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${selected?'bg-accent-purple/10 text-accent-purple':'text-text-secondary hover:bg-hover-overlay'}`;

export const SessionFolders:React.FC<SessionFoldersProps>=({selection,onSelect})=>{
  const folders=useAgentStore(state=>state.sessionFolders);
  const sessions=useAgentStore(state=>state.sessions);
  const [adding,setAdding]=useState(false);
  const [name,setName]=useState('');
  const [color,setColor]=useState<FolderColor>(SESSION_FOLDER_COLORS[0].value);
  const [error,setError]=useState('');
  const [renameTarget,setRenameTarget]=useState<SessionFolder|null>(null);
  const [deleteTarget,setDeleteTarget]=useState<SessionFolder|null>(null);
  const [dialogError,setDialogError]=useState('');
  const [notice,setNotice]=useState('');
  const live=uniqueLiveSessionIds(sessions);
  const assigned=new Set(folders.flatMap(folder=>folder.sessionIds).filter(id=>live.has(id)));
  const unfiled=live.size-assigned.size;
  const missingSelection=selection!=='all'&&selection!=='unfiled'&&!folders.some(folder=>folder.id===selection);
  const validation=validFolderName(name);
  const createFolder=()=>{
    if(validation.ok===false)return;
    const result=useAgentStore.getState().createFolder(name,color);
    if(result.ok===false){setError(result.error);return;}
    setAdding(false);setName('');setError('');setNotice('Folder created. Use a session’s options to move it.');
    if(result.folderId)onSelect(result.folderId);
  };
  const selectedLabel=selection==='all'?'All sessions':selection==='unfiled'?'Unfiled':folders.find(folder=>folder.id===selection)?.name??'Unavailable folder';
  return (
    <section aria-label="Session folders" className="px-2 py-1.5">
      <div className="flex items-center justify-between px-2 mb-1">
        <span className="text-[10px] font-bold uppercase tracking-widest text-text-tertiary">Folders</span>
        <button type="button" aria-label="Add session folder" aria-expanded={adding}
          title={folders.length>=MAX_SESSION_FOLDERS?'Folder limit reached':'Add session folder'}
          disabled={folders.length>=MAX_SESSION_FOLDERS}
          onClick={()=>{setAdding(value=>!value);setError('');setNotice('');}}
          className="flex items-center gap-1 p-1 text-[10px] rounded text-text-tertiary hover:bg-hover-overlay hover:text-text-secondary disabled:opacity-40">
          <Plus size={12}/> Add folder
        </button>
      </div>
      {adding&&(
        <form className="mb-2 bg-bg-tertiary border border-border-subtle rounded-lg p-2"
          onSubmit={event=>{event.preventDefault();createFolder();}}>
          <input value={name} onChange={event=>{setName(event.target.value);setError('');}}
            aria-label="New folder name" aria-invalid={!!error||!!name&&validation.ok===false} placeholder="Folder name..." autoFocus
            className="w-full bg-bg-secondary border border-border-subtle focus:border-accent-purple/40 outline-none rounded px-2 py-1.5 text-xs text-text-primary mb-2"/>
          <div className="flex items-center gap-1 mb-2" role="group" aria-label="Folder color">
            {SESSION_FOLDER_COLORS.map(item=>(
              <button key={item.value} type="button" aria-label={item.name} aria-pressed={color===item.value}
                onClick={()=>setColor(item.value)} style={{backgroundColor:item.value}}
                className={`w-5 h-5 rounded-full transition-all ${color===item.value?'ring-2 ring-offset-1 ring-offset-bg-tertiary ring-white':''}`}/>
            ))}
          </div>
          {(error||name&&validation.ok===false)&&<p role="alert" className="mb-2 text-[10px] text-red-400">{error||(validation.ok===false&&validation.error)}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={validation.ok===false||folders.length>=MAX_SESSION_FOLDERS}
              className="flex-1 py-1.5 bg-accent-purple text-white rounded text-[10px] font-medium disabled:opacity-40">Create folder</button>
            <button type="button" onClick={()=>{setAdding(false);setName('');setError('');}}
              className="flex-1 py-1.5 bg-bg-secondary text-text-secondary rounded text-[10px] font-medium hover:bg-bg-primary">Cancel</button>
          </div>
        </form>
      )}
      <div className="max-h-32 overflow-y-auto" role="group" aria-label="Select folder filter">
        <button type="button" aria-pressed={selection==='all'} onClick={()=>onSelect('all')} className={folderButton(selection==='all')}>
          <Folder size={14} className="shrink-0 text-text-tertiary"/>
          <span className="flex-1">All sessions</span><span className="text-[10px] font-mono text-text-tertiary">{sessions.length}</span>
        </button>
        <button type="button" aria-pressed={selection==='unfiled'} onClick={()=>onSelect('unfiled')} className={folderButton(selection==='unfiled')}>
          <FolderInput size={14} className="shrink-0 text-text-tertiary"/>
          <span className="flex-1">Unfiled</span><span className="text-[10px] font-mono text-text-tertiary">{unfiled}</span>
        </button>
        {folders.map(folder=>{
          const chosen=selection===folder.id,style=SESSION_FOLDER_COLORS.find(item=>item.value===folder.color)??SESSION_FOLDER_COLORS[0];
          return <div key={folder.id} className="flex items-center group">
            <button type="button" aria-label={`Filter folder ${folder.name}`} aria-pressed={chosen}
              onClick={()=>onSelect(folder.id)} className={folderButton(chosen)}>
              {chosen?<FolderOpen size={14} className={`shrink-0 ${style.text}`}/>:<Folder size={14} className={`shrink-0 ${style.text}`}/>}
              <span title={folder.name} className="flex-1 truncate">{folder.name}</span>
              <span className="text-[10px] font-mono text-text-tertiary">{folder.sessionIds.filter(id=>live.has(id)).length}</span>
            </button>
            <button type="button" aria-label={`Rename folder ${folder.name}`} title="Rename folder"
              onClick={()=>{setRenameTarget(folder);setDialogError('');setNotice('');}}
              className="p-1 rounded hover:bg-hover-overlay text-text-tertiary"><Edit3 size={12}/></button>
            <button type="button" aria-label={`Remove folder ${folder.name}`} title="Remove folder, keep sessions"
              onClick={()=>{setDeleteTarget(folder);setDialogError('');setNotice('');}}
              className="p-1 rounded hover:bg-red-500/10 text-text-tertiary hover:text-red-400"><Trash2 size={12}/></button>
          </div>;
        })}
      </div>
      <p className="mt-1 px-2 text-[10px] text-text-tertiary">Showing {selectedLabel}. Counts are saved folder totals.</p>
      {missingSelection&&<p role="status" className="px-2 text-[10px] text-amber-300">This folder no longer exists. Select All sessions to see everything.</p>}
      {notice&&<p role="status" className="px-2 text-[10px] text-text-tertiary">{notice}</p>}
      <PromptDialog open={!!renameTarget} title="Rename folder" label="Folder name"
        initialValue={renameTarget?.name??''} confirmLabel="Rename" error={dialogError}
        validateValue={value=>{const check=validFolderName(value);return check.ok===false?check.error:undefined;}}
        onConfirm={value=>{
          if(!renameTarget)return;
          const result=useAgentStore.getState().renameFolder(renameTarget.id,value);
          if(result.ok===false){setDialogError(result.error);return;}
          setRenameTarget(null);setDialogError('');
        }} onCancel={()=>{setRenameTarget(null);setDialogError('');}}/>
      <ConfirmDialog open={!!deleteTarget} title={`Remove folder "${deleteTarget?.name??''}"?`}
        description={dialogError||'Remove only this folder. Its sessions and their chats, tasks, files and notes stay saved and become unfiled.'}
        confirmLabel="Remove folder" destructive
        onConfirm={()=>{
          if(!deleteTarget)return;
          const result=useAgentStore.getState().removeFolder(deleteTarget.id);
          if(result.ok===false){setDialogError(result.error);return;}
          if(selection===deleteTarget.id)onSelect('all');
          setDeleteTarget(null);setDialogError('');setNotice('Folder removed. All its sessions are kept.');
        }} onCancel={()=>{setDeleteTarget(null);setDialogError('');}}/>
    </section>
  );
};

/** Deliberate local metadata-only action. No folder choice is made on behalf
 * of the user, and the original session ID is checked again at commit. */
export const MoveSessionFolderDialog:React.FC<{sessionId:string|null;onClose:()=>void}>=({sessionId,onClose})=>{
  const folders=useAgentStore(state=>state.sessionFolders);
  const sessions=useAgentStore(state=>state.sessions);
  const matches=sessions.filter(session=>session.id===sessionId);
  const session=matches.length===1?matches[0]:undefined;
  const membership=sessionId?sessionFolderMembership(folders,sessionId):null;
  const [choice,setChoice]=useState('');
  const [error,setError]=useState('');
  const inputRef=useRef<HTMLSelectElement>(null);
  useEffect(()=>{
    if(!sessionId)return;
    setChoice(sessionFolderMembership(useAgentStore.getState().sessionFolders,sessionId)??'');
    setError('');
    const frame=requestAnimationFrame(()=>inputRef.current?.focus());
    return ()=>cancelAnimationFrame(frame);
  },[sessionId]);
  useEffect(()=>{
    if(!sessionId)return;
    const listener=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.stopPropagation();onClose();}};
    window.addEventListener('keydown',listener);
    return ()=>window.removeEventListener('keydown',listener);
  },[sessionId,onClose]);
  const selectedFolder=folders.find(folder=>folder.id===choice);
  const invalid=!!choice&&!selectedFolder;
  const commit=()=>{
    if(!sessionId||!session||invalid)return;
    const result=useAgentStore.getState().moveSessionToFolder(sessionId,selectedFolder?.id??null);
    if(result.ok===false){setError(result.error);return;}
    onClose();
  };
  return (
    <AnimatePresence>
      {sessionId&&<motion.div initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}}
        className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
        <motion.div role="dialog" aria-modal="true" aria-label="Move session to folder" initial={{opacity:0,y:12}} animate={{opacity:1,y:0}}
          exit={{opacity:0,y:12}} className="w-full max-w-md rounded-xl border border-border-subtle bg-bg-secondary shadow-2xl" onClick={event=>event.stopPropagation()}>
          <div className="px-5 pt-5">
            <h2 className="text-sm font-semibold text-text-primary">Move session to folder</h2>
            <p className="mt-1 text-xs text-text-tertiary break-words">{session?session.title:'This session is no longer uniquely available.'}</p>
            {folders.length===0&&<p className="mt-2 text-xs text-text-tertiary">Create a folder first in the sidebar.</p>}
            <select aria-label="Destination folder" ref={inputRef} value={choice} disabled={!session}
              onChange={event=>{setChoice(event.target.value);setError('');}}
              className="mt-4 w-full rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent-purple/50">
              <option value="">Unfiled</option>
              {invalid&&<option value={choice} disabled>Unavailable folder</option>}
              {folders.map(folder=><option key={folder.id} value={folder.id}>{folder.name}</option>)}
            </select>
            <p className="mt-2 text-xs text-text-tertiary">This only organizes the saved session locally. It does not move its messages, files or tasks.</p>
            {(error||invalid)&&<p role="alert" className="mt-2 text-xs text-red-400">{error||(invalid?'The selected folder disappeared. Select another folder.':'')}</p>}
          </div>
          <div className="mt-5 flex items-center justify-end gap-2 border-t border-border-subtle px-5 py-4">
            <button type="button" onClick={onClose} className="rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-text-secondary hover:bg-hover-overlay">Cancel</button>
            <button type="button" onClick={commit} disabled={!session||invalid||choice===(membership??'')}
              className="rounded-lg bg-accent-purple px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40">Move session</button>
          </div>
        </motion.div>
      </motion.div>}
    </AnimatePresence>
  );
};
export default SessionFolders;
