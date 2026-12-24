/** Read-only parser for the app's exported JSON transcript, not a restore
 * or agent-memory format. Extra fields are rejected rather than imported. */
export const MAX_TRANSCRIPT_ARCHIVE_BYTES=2*1024*1024;
export const MAX_TRANSCRIPT_ARCHIVE_MESSAGES=200;
export const ARCHIVE_PAGE_UNITS=16*1024;
const format='manus-chat-transcript-v1';
const invalidMessage='This file is not a supported Manus JSON transcript. No transcript was opened. Export a session as JSON and try again.';
const sizeMessage='Choose a nonempty Manus JSON transcript up to 2 MiB. No transcript was opened.';

export interface ArchivedMessage {
  role:'user'|'assistant';timestamp:string|null;content:string;
  /** Optional archive claim from a recognized exporter, not trusted proof. */
  source?:'verified-note-lookup';
}
export interface OpenTranscriptArchive {
  title:string;
  archivedStatus:'idle'|'running'|'completed'|'failed';
  timestamp:string|null;
  messages:ArchivedMessage[];
}
export class TranscriptArchiveError extends Error {}
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;
function exactKeys(value:unknown,keys:readonly string[]):value is Record<string,unknown>{
  return record(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
}
const scalarText=(value:unknown):value is string=>typeof value==='string'&&!/[\uD800-\uDFFF]/u.test(value);
// Export serializes dates using Date.toISOString(), or null for anomalous
// historical timestamps. Reject impossible dates or executable/non-text data.
const timestamp=(value:unknown):value is string|null=>{
  if(value===null)return true;
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$|^[+-]\d{6}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value))return false;
  const time=new Date(value);
  return Number.isFinite(time.getTime())&&time.toISOString()===value;
};
const status=(value:unknown):value is OpenTranscriptArchive['archivedStatus']=>value==='idle'||value==='running'||value==='completed'||value==='failed';

export function parseTranscriptArchive(buffer:ArrayBuffer|Uint8Array):OpenTranscriptArchive {
  const bytes=buffer instanceof Uint8Array?buffer:new Uint8Array(buffer);
  if(!bytes.length||bytes.length>MAX_TRANSCRIPT_ARCHIVE_BYTES)throw new TranscriptArchiveError(sizeMessage);
  let raw:unknown;
  try {
    raw=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  }catch{throw new TranscriptArchiveError(invalidMessage);}
  if(!exactKeys(raw,['format','session','messages'])||raw.format!==format)throw new TranscriptArchiveError(invalidMessage);
  const header=raw.session;
  if(!exactKeys(header,['id','title','status','timestamp'])||
      !scalarText(header.id)||!scalarText(header.title)||!header.id||header.id.length>1024||
      header.title.length>4096||!status(header.status)||!timestamp(header.timestamp))throw new TranscriptArchiveError(invalidMessage);
  if(!Array.isArray(raw.messages)||raw.messages.length>MAX_TRANSCRIPT_ARCHIVE_MESSAGES)throw new TranscriptArchiveError(invalidMessage);
  const messages:ArchivedMessage[]=[];
  for(const item of raw.messages){
    const knownClaim=exactKeys(item,['role','timestamp','content','source'])&&item.source==='verified-note-lookup';
    if((!exactKeys(item,['role','timestamp','content'])&&!knownClaim)||
        !record(item)||(item.role!=='user'&&item.role!=='assistant')||!timestamp(item.timestamp)||!scalarText(item.content)||
        (knownClaim&&(item.role!=='assistant'||item.content.length<1||item.content.length>32||/[^0-9]/.test(item.content))))throw new TranscriptArchiveError(invalidMessage);
    messages.push({role:item.role,timestamp:item.timestamp,content:item.content,...(knownClaim?{source:'verified-note-lookup' as const}:{})});
  }
  // Original session ID is validated only as archive structure, then dropped.
  // Never reuse it, write the archive into sessions, or infer a live run.
  return {title:header.title,archivedStatus:header.status,timestamp:header.timestamp,messages};
}

/** Display archive-controlled text literally, with potentially misleading
 * invisible control/directional characters made visible. Ordinary Unicode
 * words, emoji, whitespace and right-to-left text remain present. */
export function literalArchiveText(value:string):string {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu,
    char=>`⟦U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4,'0')}⟧`);
}

/** Paginate one selected message without truncation or splitting emoji pairs.
 * The UI never inserts the full 2 MiB archive into a single DOM rendering. */
export function archiveMessagePages(content:string):string[]{
  const pages:string[]=[];
  for(let start=0;start<content.length;){
    let end=Math.min(content.length,start+ARCHIVE_PAGE_UNITS);
    if(end<content.length&&content.charCodeAt(end-1)>=0xd800&&content.charCodeAt(end-1)<=0xdbff)end--;
    pages.push(content.slice(start,end));start=end;
  }
  return pages.length?pages:[''];
}
export function transcriptArchiveError(error:unknown):string{
  return error instanceof TranscriptArchiveError?error.message:'Could not read the selected transcript. Nothing was opened.';
}
