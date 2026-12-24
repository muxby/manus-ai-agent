import { validateSessionTitle } from './sessionPresentation';

/** Local-only organizational metadata: no messages, notes, provider state or files. */
export const MAX_SESSION_FOLDERS=32;
export const MAX_SESSIONS_PER_FOLDER=256;
export const SESSION_FOLDER_COLORS=[
  {name:'Purple',value:'#7C3AED',text:'text-purple-400'},
  {name:'Blue',value:'#2563EB',text:'text-blue-400'},
  {name:'Green',value:'#059669',text:'text-emerald-400'},
  {name:'Amber',value:'#D97706',text:'text-amber-400'},
  {name:'Rose',value:'#E11D48',text:'text-rose-400'},
  {name:'Cyan',value:'#0891B2',text:'text-cyan-400'},
] as const;
export type FolderColor=typeof SESSION_FOLDER_COLORS[number]['value'];
export type FolderId=`folder_${string}`;
export type FolderSelection='all'|'unfiled'|FolderId;
export interface SessionFolder {
  id:FolderId;name:string;color:FolderColor;sessionIds:string[];
}
type SessionIdentity={id:string};
export type FolderResult={ok:true;folders:SessionFolder[];folderId?:FolderId}|{ok:false;error:string};
type FolderNameResult={ok:true;name:string}|{ok:false;error:string};
const validFolderId=(id:unknown):id is FolderId=>typeof id==='string'&&id===id.trim()&&/^folder_[a-z0-9_]{1,96}$/.test(id);
const validSessionId=(id:unknown):id is string=>typeof id==='string'&&id.length>0&&id.length<=160&&!/[\p{Cc}\u061c\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff\uD800-\uDFFF]/u.test(id);
const validColor=(color:unknown):color is FolderColor=>SESSION_FOLDER_COLORS.some(item=>item.value===color);
const nameKey=(name:string)=>name.normalize('NFC').toLowerCase();
export function validFolderName(value:unknown):FolderNameResult {
  const result=validateSessionTitle(value);
  return result.ok?{ok:true,name:result.title}:{ok:false,error:'Use a nonempty single-line folder name up to 120 UTF-8 bytes, without control or directional formatting characters.'};
}

export function uniqueLiveSessionIds(sessions:readonly SessionIdentity[]):Set<string>{
  const ids=new Set<string>(),duplicates=new Set<string>();
  for(const session of sessions){
    if(!session||!validSessionId(session.id))continue;
    if(ids.has(session.id))duplicates.add(session.id);
    ids.add(session.id);
  }
  duplicates.forEach(id=>ids.delete(id));
  return ids;
}

/** Rehydrate bounded, allowlisted metadata only. First valid assignment wins.
 * Discard invalid/unknown IDs rather than ever bind to an arbitrary record. */
export function sanitizeSessionFolders(raw:unknown,sessions:readonly SessionIdentity[]):SessionFolder[]{
  if(!Array.isArray(raw))return [];
  const live=uniqueLiveSessionIds(sessions),usedSessions=new Set<string>(),ids=new Set<FolderId>(),names=new Set<string>();
  const result:SessionFolder[]=[];
  for(const entry of raw.slice(0,MAX_SESSION_FOLDERS)){
    if(!entry||typeof entry!=='object'||!validFolderId(entry.id)||ids.has(entry.id))continue;
    const name=validFolderName(entry.name);
    if(name.ok===false||names.has(nameKey(name.name)))continue;
    const sessionIds:string[]=[];
    for(const id of Array.isArray(entry.sessionIds)?entry.sessionIds.slice(0,MAX_SESSIONS_PER_FOLDER):[]){
      if(!validSessionId(id)||!live.has(id)||usedSessions.has(id))continue;
      usedSessions.add(id);sessionIds.push(id);
    }
    result.push({id:entry.id,name:name.name,color:validColor(entry.color)?entry.color:SESSION_FOLDER_COLORS[0].value,sessionIds});
    ids.add(entry.id);names.add(nameKey(name.name));
  }
  return result;
}

let sequence=0;
export function createSessionFolder(current:unknown,sessions:readonly SessionIdentity[],value:unknown,color:unknown):FolderResult {
  const folders=sanitizeSessionFolders(current,sessions),name=validFolderName(value);
  if(name.ok===false)return name;
  if(folders.length>=MAX_SESSION_FOLDERS)return {ok:false,error:`The limit is ${MAX_SESSION_FOLDERS} folders. Remove an unused folder before creating one.`};
  if(folders.some(folder=>nameKey(folder.name)===nameKey(name.name)))return {ok:false,error:'A folder with that name already exists.'};
  if(!validColor(color))return {ok:false,error:'Select one of the available folder colors.'};
  let folderId:FolderId;
  do{folderId=`folder_${Math.max(0,Date.now()).toString(36)}_${(sequence++).toString(36)}`;}
  while(folders.some(folder=>folder.id===folderId));
  return {ok:true,folderId,folders:[...folders,{id:folderId,name:name.name,color,sessionIds:[]}]};
}

export function renameSessionFolder(current:unknown,sessions:readonly SessionIdentity[],id:FolderId,value:unknown):FolderResult{
  const folders=sanitizeSessionFolders(current,sessions),name=validFolderName(value);
  if(name.ok===false)return name;
  if(!folders.some(folder=>folder.id===id))return {ok:false,error:'This folder is no longer available.'};
  if(folders.some(folder=>folder.id!==id&&nameKey(folder.name)===nameKey(name.name)))return {ok:false,error:'A folder with that name already exists.'};
  return {ok:true,folders:folders.map(folder=>folder.id===id?{...folder,name:name.name}:folder)};
}

/** Removing a folder alters only folder metadata. Sessions and their stored
 * records stay in AgentStore and become unfiled. */
export function removeSessionFolder(current:unknown,sessions:readonly SessionIdentity[],id:FolderId):FolderResult{
  const folders=sanitizeSessionFolders(current,sessions);
  if(!folders.some(folder=>folder.id===id))return {ok:false,error:'This folder is no longer available.'};
  return {ok:true,folders:folders.filter(folder=>folder.id!==id)};
}

export function moveSessionToFolder(current:unknown,sessions:readonly SessionIdentity[],sessionId:string,folderId:FolderId|null):FolderResult {
  const folders=sanitizeSessionFolders(current,sessions);
  if(!uniqueLiveSessionIds(sessions).has(sessionId))return {ok:false,error:'This session is no longer uniquely available.'};
  if(folderId!==null){
    const target=folders.find(folder=>folder.id===folderId);
    if(!target)return {ok:false,error:'This folder is no longer available.'};
    if(!target.sessionIds.includes(sessionId)&&target.sessionIds.length>=MAX_SESSIONS_PER_FOLDER)return {ok:false,error:`This folder already contains ${MAX_SESSIONS_PER_FOLDER} sessions. Move one out first.`};
  }
  return {ok:true,folders:folders.map(folder=>{
    if(folder.id===folderId)return folder.sessionIds.includes(sessionId)?folder:{...folder,sessionIds:[...folder.sessionIds,sessionId]};
    return folder.sessionIds.includes(sessionId)?{...folder,sessionIds:folder.sessionIds.filter(id=>id!==sessionId)}:folder;
  })};
}

export function sessionFolderMembership(folders:readonly SessionFolder[],sessionId:string):FolderId|null{
  return folders.find(folder=>folder.sessionIds.includes(sessionId))?.id??null;
}

/** undefined = no folder constraint; [] = selected empty/unavailable folder.
 * Apply this constraint to the existing metadata search, never as another list. */
export function sessionIdsForFolder(current:unknown,sessions:readonly SessionIdentity[],selection:FolderSelection):string[]|undefined{
  if(selection==='all')return undefined;
  const folders=sanitizeSessionFolders(current,sessions);
  if(selection==='unfiled'){
    const filed=new Set(folders.flatMap(folder=>folder.sessionIds));
    return [...uniqueLiveSessionIds(sessions)].filter(id=>!filed.has(id));
  }
  return folders.find(folder=>folder.id===selection)?.sessionIds??[];
}
