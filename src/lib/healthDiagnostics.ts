// Health is a local status snapshot, not a model, credential, or queue liveness
// test. Keep credential values and provider calls out of this surface.
const supportedCloudProviders=['anthropic','openai','google'] as const;
export function recordedCredentialPresence(metadata:unknown) {
  const counts={saved:0,missing:0,unavailable:0,unchecked:0};
  const values=metadata&&typeof metadata==='object'&&!Array.isArray(metadata)?metadata as Record<string,unknown>:{};
  for(const provider of supportedCloudProviders){
    const row=Object.prototype.hasOwnProperty.call(values,provider)?values[provider]:null;
    const value=row&&typeof row==='object'&&!Array.isArray(row)?row as Record<string,unknown>:{};
    if(value.unavailable===true)counts.unavailable++;
    else if(value.saved===true)counts.saved++;
    else if(value.saved===false&&value.unavailable!==true)counts.missing++;
    else counts.unchecked++;
  }
  return counts;
}
export function credentialPresenceSummary(metadata:unknown):string {
  const {saved,missing,unavailable,unchecked}=recordedCredentialPresence(metadata);
  return `Last recorded status: ${saved} reported saved, ${missing} reported missing, ${unavailable} unavailable, ${unchecked} not checked. Health does not read the keychain or test providers.`;
}

type ProbeStorage=Pick<Storage,'getItem'|'setItem'|'removeItem'>;
/** Checks a disposable marker only. Never read or change the transcript keys,
 * never replace a pre-existing marker, and require cleanup to succeed. */
export function probeDisposableStorage(storage:ProbeStorage, id:()=>string):boolean {
  let key:string;
  try {
    key='manus-health-check-'+id();
    if(storage.getItem(key)!==null)return false;
    storage.setItem(key,'ok');
  } catch {return false;}
  let readable=false,removed=false;
  try {readable=storage.getItem(key)==='ok';}catch{/* no raw errors */}
  try {storage.removeItem(key);removed=storage.getItem(key)===null;}catch{/* no false durability claim */}
  return readable&&removed;
}
