// Portable endpoint metadata only. No transport, discovery, credentials,
// schema, arguments, tool result, model, filesystem or clipboard access.
import {parseUnambiguousLocalJson} from './unambiguousLocalJson';
import {loadLocalMcpInventory,saveLocalMcpInventory,validateLocalMcpMetadata,
  MAX_LOCAL_MCP_ENDPOINTS,MAX_LOCAL_MCP_STORAGE_BYTES,type LocalMcpInventory,type SavedServer} from './localMcpInventory';

export const MCP_TRANSFER_LIMIT=20*1024;
const FORMAT='manus-local-mcp-endpoints';
const stale='Saved endpoints or the transfer review changed. Reopen and review again; nothing was saved.';
const bad=()=>Error('Choose an unambiguous version 1 MCP endpoint JSON backup with only exact labels and loopback addresses.');
type Store=Pick<Storage,'getItem'|'setItem'>;
const fields=(value:unknown,keys:readonly string[]):value is Record<string,unknown>=>Boolean(value&&typeof value==='object'&&
  !Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k)));
export const boundedMcpTransfer=(text:unknown):text is string=>typeof text==='string'&&text.length<=MCP_TRANSFER_LIMIT&&new TextEncoder().encode(text).byteLength<=MCP_TRANSFER_LIMIT;
// Display reversible JSON escapes for invisible format characters in valid
// saved labels (including joiners in emoji). Never silently alter metadata.
function visibleJson(value:unknown):string{
  return JSON.stringify(value,null,2).replace(/[\u007f-\u009f\u2028\u2029\p{Cf}]/gu,character=>
    character.split('').map(unit=>'\\u'+unit.charCodeAt(0).toString(16).padStart(4,'0')).join(''));
}

function freeze(entries:readonly SavedServer[]){return Object.freeze(entries.map(row=>Object.freeze({name:row.name,endpoint:row.endpoint})));}
function canonical(row:unknown):SavedServer{
  if(!fields(row,['name','endpoint'])||typeof row.name!=='string'||/[\uD800-\uDFFF]/u.test(row.name))throw bad();
  try{
    const valid=validateLocalMcpMetadata(row.name,row.endpoint);
    if(valid.name!==row.name||valid.endpoint!==row.endpoint)throw bad();
    return valid;
  }catch{throw bad();}
}
// The ordinary legacy loader may normalize its saved address or label.
// A transfer must not silently rewrite a previously ambiguous/normalized
// representation that is absent from the explicit additions preview.
const invalidStored=()=>Error('Saved MCP metadata is ambiguous or noncanonical. Review it with the existing endpoint controls before transferring.');
function exactStored(current:LocalMcpInventory){
  if(current.raw===null){if(current.entries.length)throw invalidStored();return;}
  const rows=parseUnambiguousLocalJson(current.raw,invalidStored);
  if(!Array.isArray(rows)||rows.length!==current.entries.length)throw invalidStored();
  for(const [i,row] of rows.entries()){
    const expected=current.entries[i];
    if(!fields(row,['name','endpoint'])||row.name!==expected.name||row.endpoint!==expected.endpoint)throw invalidStored();
  }
}
function requireCurrent(storage:Pick<Storage,'getItem'>,observed:LocalMcpInventory,owns:()=>boolean){
  if(owns()!==true)throw Error(stale);
  const current=loadLocalMcpInventory(storage);
  if(current.raw!==observed.raw)throw Error(stale);
  exactStored(current);
  if(owns()!==true)throw Error(stale);
  return current;
}
export function exportLocalMcpTransfer(storage:Pick<Storage,'getItem'>,observed:LocalMcpInventory,owns:()=>boolean):string{
  const current=requireCurrent(storage,observed,owns);
  let entries:readonly SavedServer[];
  try{entries=freeze(current.entries.map(canonical));}
  catch{throw Error('This inventory contains a legacy or unsupported entry. Remove it explicitly before exporting a portable backup. No entries were changed.');}
  const text=visibleJson({format:FORMAT,version:1,entries});
  if(!boundedMcpTransfer(text))throw bad();
  requireCurrent(storage,observed,owns);
  return text;
}
export type McpImportReview=Readonly<{additions:readonly SavedServer[];identical:readonly SavedServer[];preview:string}>;
type Plan=Readonly<{source:string;storage:Store;observed:LocalMcpInventory;next:readonly SavedServer[]}>;
const reviews=new WeakMap<McpImportReview,Plan>();
export function prepareLocalMcpTransfer(storage:Store,observed:LocalMcpInventory,text:string,owns:()=>boolean):McpImportReview{
  if(!boundedMcpTransfer(text)||!text.trim())throw bad();
  const decoded=parseUnambiguousLocalJson(text,bad);
  if(!fields(decoded,['format','version','entries'])||decoded.format!==FORMAT||decoded.version!==1||
    !Array.isArray(decoded.entries)||decoded.entries.length>MAX_LOCAL_MCP_ENDPOINTS)throw bad();
  const incoming:SavedServer[]=[],seen=new Set<string>();
  for(const row of decoded.entries){
    const entry=canonical(row);
    if(seen.has(entry.endpoint))throw Error('The backup contains duplicate endpoints. No settings were saved.');
    seen.add(entry.endpoint);incoming.push(entry);
  }
  const current=requireCurrent(storage,observed,owns);
  const additions:SavedServer[]=[],identical:SavedServer[]=[];
  for(const entry of incoming){
    const existing=current.entries.find(row=>row.endpoint===entry.endpoint);
    if(!existing)additions.push(entry);
    else if(existing.name===entry.name)identical.push(entry);
    else throw Error('An endpoint has a different saved label. No settings were saved.');
  }
  const next=freeze([...current.entries,...additions]);
  const raw=JSON.stringify(next);
  if(next.length>MAX_LOCAL_MCP_ENDPOINTS||new TextEncoder().encode(raw).byteLength>MAX_LOCAL_MCP_STORAGE_BYTES)
    throw Error('The merged inventory would exceed the local endpoint limit. No settings were saved.');
  const add=freeze(additions),same=freeze(identical);
  const review=Object.freeze({additions:add,identical:same,preview:visibleJson({additions:add,identical:same})});
  requireCurrent(storage,observed,owns);
  reviews.set(review,Object.freeze({source:text,storage,observed,next}));
  return review;
}
export function discardLocalMcpTransfer(review:McpImportReview){reviews.delete(review);}
export function commitLocalMcpTransfer(storage:Store,review:McpImportReview,source:string,owns:()=>boolean):LocalMcpInventory{
  const plan=reviews.get(review);reviews.delete(review);
  if(!plan||plan.storage!==storage||plan.source!==source||owns()!==true)throw Error(stale);
  if(!review.additions.length)throw Error('There are no new endpoints to save.');
  return saveLocalMcpInventory(storage,plan.observed,plan.next,owns);
}
