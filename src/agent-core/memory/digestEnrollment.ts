// Storage enrollment and erasure only. No indexing, transcript, provider,
// audit, startup sweep or model dependencies on the session-delete path.
export const PREFIX = 'manus-session-digest/v1/';
const MAX_ENROLLED = 16;
export const id = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9:_-]{1,128}$/.test(s);
export const token = (s: unknown): s is string => typeof s === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(s);
export const pref = (s:string) => PREFIX+'enabled/'+s;
export const data = (s:string) => PREFIX+'cache/'+s;
const changed = new EventTarget();
export const notify = () => changed.dispatchEvent(new Event('change'));
export const subscribeDigestSettings = (callback:()=>void) => {
  changed.addEventListener('change',callback);
  if (typeof window !== 'undefined') window.addEventListener('storage',callback);
  return () => {
    changed.removeEventListener('change',callback);
    if (typeof window !== 'undefined') window.removeEventListener('storage',callback);
  };
};
export function storage(): Storage | undefined { try {return globalThis.localStorage;} catch {return;} }
export function keys(s:Storage, prefix:string) {
  const out:string[]=[];
  for (let i=0;i<s.length;i++) { const key=s.key(i); if(key?.startsWith(prefix)) out.push(key); }
  return out;
}
export function digestEnabled(session:unknown):boolean {
  try {return id(session) && token(storage()?.getItem(pref(session)));} catch {return false;}
}
// New exclusion leaves are generation-qualified. Cleanup must not retire
// the exclusions belonging to a newer enrollment created by another tab.
function eraseSuppressionKeys(s:Storage,session:string) {
  const legacy=PREFIX+'suppressed/'+session;
  if(s.getItem(pref(session))===null)s.removeItem(legacy);
  for(const key of keys(s,legacy+'/')){
    const generation=key.slice(legacy.length+1).split('/')[0];
    if(s.getItem(pref(session))!==generation)s.removeItem(key);
  }
}
export function enableSessionDigest(session:string):boolean {
  try {
    const s=storage();
    if(!s || !id(session))return false;
    if(digestEnabled(session))return true;
    if(keys(s,PREFIX+'enabled/').length>=MAX_ENROLLED)return false;
    s.removeItem(data(session));eraseSuppressionKeys(s,session);
    s.setItem(pref(session),crypto.randomUUID());
    notify();
    return digestEnabled(session);
  } catch{return false;}
}
export function forgetSessionDigest(session:string):boolean {
  try{
    const s=storage();
    if(!s || !id(session)) return false;
    // Revoke first: a leftover cache is ineligible even if deletion fails.
    s.removeItem(pref(session)); s.removeItem(data(session)); eraseSuppressionKeys(s,session); notify(); return true;
  }catch{return false;}
}
export function forgetAllSessionDigests():boolean {
  try{
    const s=storage(); if(!s)return false;
    for(const key of keys(s,PREFIX))s.removeItem(key);
    notify(); return true;
  }catch{return false;}
}
