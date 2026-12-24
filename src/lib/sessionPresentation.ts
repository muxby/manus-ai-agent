import type { AgentSession } from '../store/useAgentStore';

const MAX_LABEL_BYTES=120;
const bytes=(text:string)=>new TextEncoder().encode(text).length;
const unsafeLabel=/[\p{Cc}\u061c\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff\uD800-\uDFFF]/u;
const badTitle='Use a nonempty single-line session title up to 120 UTF-8 bytes, without control or directional formatting characters.';
export type RenameSessionResult={ok:true;title:string}|{ok:false;error:string};

export function validateSessionTitle(value:unknown):RenameSessionResult {
  if(typeof value!=='string'||unsafeLabel.test(value))return {ok:false,error:badTitle};
  const title=value.trim();
  return title && bytes(title)<=MAX_LABEL_BYTES ? {ok:true,title}:{ok:false,error:badTitle};
}

// Copy labels only. A long older title must not create a misleading truncated
// surrogate or an invalid title; keep as many complete code points as fit.
export function emptyCopyTitle(value:string):string {
  const suffix=' (empty copy)';
  const raw=typeof value==='string'&&!unsafeLabel.test(value)?value.trim():'';
  let prefix='';
  for(const cp of raw||'New Session'){
    if(bytes(prefix+cp+suffix)>MAX_LABEL_BYTES)break;
    prefix+=cp;
  }
  return (prefix.trimEnd()||'New Session')+suffix;
}

const normalized=(value:unknown)=>typeof value==='string'?value.normalize('NFC').trim().replace(/\s+/gu,' ').toLowerCase():'';
export function sessionTagKey(value:unknown):string {
  if(typeof value!=='string'||unsafeLabel.test(value)||bytes(value.trim())>MAX_LABEL_BYTES)return '';
  return normalized(value);
}
export interface SessionTagOption {key:string;label:string;count:number}
const lexical=(a:string,b:string)=>a<b?-1:a>b?1:0;
export function sessionTagOptions(sessions:readonly AgentSession[]):SessionTagOption[] {
  const tags=new Map<string,SessionTagOption>();
  for(const session of sessions){
    const within=new Set<string>();
    for(const raw of Array.isArray(session.tags)?session.tags:[]){
      const key=sessionTagKey(raw);
      if(!key)continue;
      const label=raw.trim().normalize('NFC');
      const existing=tags.get(key);
      if(!existing)tags.set(key,{key,label,count:1});
      else{
        if(!within.has(key))existing.count++;
        if(lexical(label,existing.label)<0)existing.label=label;
      }
      within.add(key);
    }
  }
  return [...tags.values()].sort((a,b)=>b.count-a.count||lexical(a.key,b.key));
}

export interface GroupedSessions {label:string;sessions:AgentSession[]}
export interface SessionSearchFilters {
  favoriteOnly?:boolean;
  status?:AgentSession['status']|'all';
  tags?:readonly string[];
  sessionIds?:readonly string[];
}
const DAY=24*60*60*1000;
const localDay=(date:Date)=>Date.UTC(date.getFullYear(),date.getMonth(),date.getDate())/DAY;
const groupOrder=['Today','Yesterday','Last 7 Days','Older','Other dates'];
export function sessionDateGroup(timestamp:number, now:number):string {
  if(!Number.isFinite(timestamp)||!Number.isFinite(now))return 'Other dates';
  const difference=localDay(new Date(now))-localDay(new Date(timestamp));
  if(!Number.isFinite(difference)||difference<0)return 'Other dates';
  if(difference===0)return 'Today';
  if(difference===1)return 'Yesterday';
  if(difference<=7)return 'Last 7 Days';
  return 'Older';
}

// Local title/tag metadata only. Never search conversation content, notes,
// model prompts, or a different storage index from a sidebar filter.
export function buildSessionSearch(sessions:readonly AgentSession[],query:string,filters:SessionSearchFilters={},now=Date.now()){
  const terms=normalized(query).split(' ').filter(Boolean);
  const selected=(filters.tags??[]).map(sessionTagKey);
  const inFolder=filters.sessionIds===undefined?null:new Set(filters.sessionIds);
  const filtered=sessions.filter(session=>{
    if(inFolder&&!inFolder.has(session.id))return false;
    if(filters.favoriteOnly&&!session.favorite)return false;
    if(filters.status&&filters.status!=='all'&&session.status!==filters.status)return false;
    const tags=(Array.isArray(session.tags)?session.tags:[]).map(sessionTagKey).filter(Boolean);
    if(selected.some(key=>!key||!tags.includes(key)))return false;
    const metadata=[normalized(session.title),...tags];
    return terms.every(term=>metadata.some(value=>value.includes(term)));
  });
  const groups=new Map<string,AgentSession[]>();
  for(const session of filtered){
    const label=sessionDateGroup(session.timestamp,now);
    const group=groups.get(label)??[];
    group.push(session);groups.set(label,group);
  }
  for(const group of groups.values())group.sort((a,b)=>b.timestamp-a.timestamp||lexical(a.id,b.id));
  const grouped:GroupedSessions[]=groupOrder.filter(label=>groups.has(label)).map(label=>({label,sessions:groups.get(label)!}));
  return {grouped,filteredCount:filtered.length,totalCount:sessions.length};
}

// The legacy database view can lag a React session change. Display only
// records whose owner is still the exact current session.
export interface LegacySessionSnapshot<S extends {id:string},M extends {session_id:string}> {
  owner:string;session:S|null;messages:M[];
}
export function scopedLegacySessionSnapshot<S extends {id:string},M extends {session_id:string}>(
  id:string,snapshot:LegacySessionSnapshot<S,M>,
):{session:S|null;messages:M[]} {
  if(!id||snapshot.owner!==id)return {session:null,messages:[]};
  return {session:snapshot.session?.id===id?snapshot.session:null,
    messages:snapshot.messages.filter(message=>message?.session_id===id)};
}
export function visibleSessionTitle(id:string|null,local:Pick<AgentSession,'id'|'title'>|undefined,
  legacy:{id:string;title:string}|null):string {
  if(!id)return 'New Session';
  const exact=local?.id===id?local:legacy?.id===id?legacy:undefined;
  return typeof exact?.title==='string'&&exact.title.trim()?exact.title:'New Session';
}
