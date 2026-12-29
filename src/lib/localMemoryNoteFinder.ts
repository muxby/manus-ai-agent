import { eligibleMemoryNote } from '../tools/memoryNotes';
import { MAX_MEMORY_NOTES, MAX_MEMORY_NOTE_BYTES, MAX_MEMORY_TITLE_BYTES, memoryTextBytes, type WorkspaceIndexDocument } from '../store/useWorkspaceIndexStore';

export const MAX_MEMORY_FINDER_QUERY_UNITS=128;
const MAX_QUERY_BYTES=256;
const MAX_INDEX_RECORDS=1000+MAX_MEMORY_NOTES;
const invalidQuery=/[\p{Cc}\p{Cf}\u2028\u2029\uD800-\uDFFF]/u;
const invalidId=/[\p{Cc}\p{Cf}\uD800-\uDFFF]/u;
export type MemoryMatchLocation='title'|'text'|'both';
export type MemoryFinderRow=Readonly<{title:string;match:MemoryMatchLocation}>;
export type ReviewedMemoryNote=Readonly<{title:string;text:string}>;
export interface LocalMemorySearch {
  readonly rows:readonly MemoryFinderRow[];
  readonly eligibleCount:number;
  readonly excludedCount:number;
  /** The receipt is local and only current against this exact collection. */
  readonly current:(documents:unknown)=>boolean;
  /** No note body is in a presentation row. Review requires a fresh check. */
  readonly review:(index:number,documents:unknown)=>ReviewedMemoryNote|undefined;
  /** Resolve only the most recent exact local preview, never a title/ID lookup. */
  readonly selection:(review:ReviewedMemoryNote,documents:unknown)=>WorkspaceIndexDocument|undefined;
}
type Outcome=Readonly<{kind:'ok';receipt:LocalMemorySearch}|{kind:'invalid-query'|'unavailable'}>;
type RecordKey=Readonly<{record:WorkspaceIndexDocument;source:WorkspaceIndexDocument['source'];id:string}>;
type NoteSnapshot=Readonly<RecordKey&{title:string;text:string;revision:number}>;
type Snapshot=Readonly<{records:readonly RecordKey[];notes:readonly NoteSnapshot[];memoryCount:number}>;

function own(record:object,key:string):unknown {
  const descriptor=Object.getOwnPropertyDescriptor(record,key);
  return descriptor&&'value' in descriptor?descriptor.value:undefined;
}

/** Capture only the bounded eligible manual-note subset. File/session bodies
 * are never inspected. Ambiguous or oversized collections fail closed rather
 * than silently returning an incomplete search. Legacy ineligible notes stay
 * in storage and are counted, not opened or modified by this finder. */
function snapshot(documents:unknown):Snapshot|undefined {
  try{
    if(!Array.isArray(documents))return;
    if(Object.getPrototypeOf(documents)!==Array.prototype||Object.getOwnPropertyDescriptor(documents,Symbol.iterator))return;
    const length=own(documents,'length');
    if(typeof length!=='number'||!Number.isSafeInteger(length)||length<0||length>MAX_INDEX_RECORDS)return;
    const seen=new Set<string>(),records:RecordKey[]=[],notes:NoteSnapshot[]=[];
    let memoryCount=0,indexCount=0;
    // Do not invoke a custom iterator or accessor-backed/sparse slot.
    for(let index=0;index<length;index++){
      const slot=Object.getOwnPropertyDescriptor(documents,String(index));
      if(!slot||!('value' in slot))return;
      const record=slot.value;
      if(!record||typeof record!=='object'||Array.isArray(record))return;
      const prototype=Object.getPrototypeOf(record);
      if(prototype!==Object.prototype&&prototype!==null)return;
      const source=own(record,'source'),id=own(record,'id');
      if((source!=='memory'&&source!=='file'&&source!=='session')||typeof id!=='string'||!id
        ||id.length>4096||invalidId.test(id)||seen.has(id))return;
      seen.add(id);
      const key:RecordKey=Object.freeze({record,source,id});
      records.push(key);
      if(source!=='memory'){if(++indexCount>1000)return;continue;}
      if(++memoryCount>MAX_MEMORY_NOTES)return;
      const title=own(record,'title'),text=own(record,'content'),revision=own(record,'updatedAt');
      // Bound code units before the existing UTF-8/format eligibility check.
      // Oversized old notes need not be encoded or scanned to exclude them.
      if(id.length>160||typeof title!=='string'||title.length>MAX_MEMORY_TITLE_BYTES
        ||typeof text!=='string'||text.length>MAX_MEMORY_NOTE_BYTES
        ||typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<0)continue;
      if(!eligibleMemoryNote({id,source,title,content:text,updatedAt:revision}))continue;
      notes.push(Object.freeze({...key,title,text,revision}));
    }
    return Object.freeze({records:Object.freeze(records),notes:Object.freeze(notes),memoryCount});
  }catch{return;}
}
function sameSnapshot(a:Snapshot,b:Snapshot):boolean {
  return a.memoryCount===b.memoryCount&&a.records.length===b.records.length&&a.notes.length===b.notes.length
    &&a.records.every((entry,i)=>entry.record===b.records[i].record&&entry.id===b.records[i].id&&entry.source===b.records[i].source)
    &&a.notes.every((entry,i)=>entry.record===b.notes[i].record&&entry.id===b.notes[i].id
      &&entry.title===b.notes[i].title&&entry.text===b.notes[i].text&&entry.revision===b.notes[i].revision);
}

/** User-initiated local literal phrase matching. No token ranking, vector
 * fallback, model, persistence, attachment, draft write or tool capability. */
export function findLocalMemoryNotes(documents:unknown,query:unknown):Outcome {
  if(typeof query!=='string'||query.length>MAX_MEMORY_FINDER_QUERY_UNITS||invalidQuery.test(query)
    ||memoryTextBytes(query)>MAX_QUERY_BYTES||!query.trim())return {kind:'invalid-query'};
  const needle=query.trim().toLowerCase(),original=snapshot(documents);
  if(!original)return {kind:'unavailable'};
  const matched:NoteSnapshot[]=[],rows:MemoryFinderRow[]=[];
  for(const note of original.notes){
    const title=note.title.toLowerCase().includes(needle),text=note.text.toLowerCase().includes(needle);
    if(!title&&!text)continue;
    matched.push(note);
    rows.push(Object.freeze({title:note.title,match:title&&text?'both':title?'title':'text'}));
  }
  // The note bytes and exact source are held privately in this closure; the
  // selectable rows expose only title and match location, never stored IDs.
  const current=(live:unknown)=>{
    if(live!==documents)return false;
    const next=snapshot(live);
    return !!next&&sameSnapshot(original,next);
  };
  let reviewed:Readonly<{preview:ReviewedMemoryNote;note:NoteSnapshot}>|undefined;
  const receipt:LocalMemorySearch=Object.freeze({
    rows:Object.freeze(rows),
    eligibleCount:original.notes.length,
    excludedCount:original.memoryCount-original.notes.length,
    current,
    review(index:number,live:unknown){
      if(!Number.isSafeInteger(index)||index<0||index>=matched.length||!current(live))return;
      const note=matched[index],preview=Object.freeze({title:note.title,text:note.text});
      reviewed=Object.freeze({preview,note});
      return preview;
    },
    selection(preview:ReviewedMemoryNote,live:unknown){
      const exact=reviewed;
      if(!exact||exact.preview!==preview||!current(live)||reviewed!==exact||
        original.notes.filter(note=>note.title===exact.note.title).length!==1)return;
      return exact.note.record;
    },
  });
  return Object.freeze({kind:'ok',receipt});
}
