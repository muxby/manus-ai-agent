/** Separate, bounded data-only recipe install allowlist. No executable code,
 * packages, external registries, durable run grants, inputs, or results. */
import {parseUnambiguousLocalJson} from '../../lib/unambiguousLocalJson';
import {applyLocalTextRecipe,canonicalLocalTextRecipe,parseLocalTextRecipe,validateLocalTextInput,type LocalTextPlugin,type LocalTextInvocation} from './localTextRecipeDefinition';

export const INSTALLED_RECIPE_KEY='manus.installed-local-text-recipes.v1';
const LOCK='manus.installed-local-text-recipes.v1.exclusive';
const MAX_ENTRIES=16,MAX_BYTES=64*1024,MAX_MANIFEST=2048;
const enc=new TextEncoder(),digestPattern=/^[a-f0-9]{64}$/;
const stale=()=>Error('This installed recipe review changed or expired. Review the current installation again.');
const malformed=()=>Error('Installed recipe storage is invalid or unsupported. Existing records were not changed.');
const unsupported=()=>Error('Installed recipes require secure SHA-256, local storage and exclusive Web Locks. No unlocked fallback is available.');
const sourceName=(name:string)=>typeof name==='string'&&/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/.test(name)&&name.endsWith('.json')?name:'Local recipe file';
const validSource=(kind:unknown,label:unknown)=>kind==='paste'?label==='Pasted recipe':kind==='file'&&typeof label==='string'&&(label==='Local recipe file'||sourceName(label)===label);
const owns=(fn:()=>boolean)=>{try{return fn()===true;}catch{return false;}};
function needCurrent(fn:()=>boolean,signal?:AbortSignal){if(signal?.aborted||!owns(fn))throw stale();}
function exactKeys(value:unknown,keys:string):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')===keys;}
const versionPattern=/^(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,2})$/;
type SourceKind='file'|'paste';
export type InstallReview=Readonly<{plugin:LocalTextPlugin;manifest:string;fingerprint:string;rawFingerprint:string;sourceKind:SourceKind;sourceLabel:string}>;
type RecordData=Readonly<{generation:number;disabled:boolean;manifest:string;fingerprint:string;rawFingerprint:string;sourceKind:SourceKind;sourceLabel:string}>;
export type InstalledRecipe=Readonly<RecordData&{plugin:LocalTextPlugin}>;
export type EnabledRecipe=Readonly<{record:InstalledRecipe}>;
export type InstalledInvocation=Readonly<LocalTextInvocation&{installation:InstalledRecipe}>;
export type TransferredInstalledRecipe=Readonly<LocalTextInvocation&{installation:InstalledRecipe}>;
export interface InstalledRecipeHost {
  storage():Pick<Storage,'getItem'|'setItem'>;
  lock<T>(work:()=>Promise<T>,signal:AbortSignal):Promise<T>;
  digest(bytes:Uint8Array):Promise<string>;
  subscribe(callback:(observed:string|null)=>void):()=>void;
}
type Snapshot={raw:string|null;revision:number;entries:readonly InstalledRecipe[]};
function recordData(record:InstalledRecipe|RecordData):RecordData {
  return {generation:record.generation,disabled:record.disabled,manifest:record.manifest,fingerprint:record.fingerprint,rawFingerprint:record.rawFingerprint,sourceKind:record.sourceKind,sourceLabel:record.sourceLabel};
}
const same=(a:InstalledRecipe,b:InstalledRecipe)=>JSON.stringify(recordData(a))===JSON.stringify(recordData(b));
const identity=(p:LocalTextPlugin)=>p.name.toLowerCase()+'\u0000'+p.version;
function parseSnapshot(raw:string|null):Snapshot{
  if(raw===null)return {raw,revision:0,entries:[]};
  if(raw.length>MAX_BYTES||enc.encode(raw).length>MAX_BYTES)throw malformed();
  const envelope=parseUnambiguousLocalJson(raw,malformed);
  if(!exactKeys(envelope,'entries,revision,version')||envelope.version!==1||typeof envelope.revision!=='number'||!Number.isSafeInteger(envelope.revision)||envelope.revision<1||
    !Array.isArray(envelope.entries)||envelope.entries.length>MAX_ENTRIES)throw malformed();
  const revision=envelope.revision,seenNames=new Set<string>(),seenDigests=new Set<string>(),seenGenerations=new Set<number>();
  const entries:InstalledRecipe[]=envelope.entries.map(row=>{
    if(!exactKeys(row,'disabled,fingerprint,generation,manifest,rawFingerprint,sourceKind,sourceLabel')||typeof row.generation!=='number'||
      !Number.isSafeInteger(row.generation)||row.generation<1||row.generation>revision||seenGenerations.has(row.generation)||typeof row.disabled!=='boolean'||
      typeof row.manifest!=='string'||typeof row.fingerprint!=='string'||!digestPattern.test(row.fingerprint)||typeof row.rawFingerprint!=='string'||!digestPattern.test(row.rawFingerprint)||
      !validSource(row.sourceKind,row.sourceLabel))throw malformed();
    const plugin=parseLocalTextRecipe(row.manifest);
    if(!versionPattern.test(plugin.version)||canonicalLocalTextRecipe(plugin)!==row.manifest||seenNames.has(identity(plugin))||seenDigests.has(row.fingerprint))throw malformed();
    seenNames.add(identity(plugin));seenDigests.add(row.fingerprint);seenGenerations.add(row.generation);
    return Object.freeze({...recordData(row as RecordData),plugin});
  });
  return {raw,revision,entries:Object.freeze(entries)};
}
const encodeSnapshot=(revision:number,entries:readonly InstalledRecipe[])=>JSON.stringify({version:1,revision,entries:entries.map(recordData)});
type EnabledLease={record:InstalledRecipe;owner:()=>boolean;retired:boolean;off:()=>void;active?:InstalledInvocation};
type InvocationLease={enabled:EnabledRecipe;used:boolean};
type TransferLease={catalog:InstalledRecipeInventory;record:InstalledRecipe;used:boolean;retired:boolean};
const transfers=new WeakMap<TransferredInstalledRecipe,TransferLease>();

/** Every durable mutation/read or installed execution is serialized by the
 * same origin-exclusive Web Lock. A new generation is assigned on every
 * install/disable/restore. Removal retains the revision (including empty
 * inventory); stale handles never revive after remove/reinstall. */
export class InstalledRecipeInventory {
  private reviews=new WeakMap<InstallReview,{owner:()=>boolean}>();
  private records=new WeakSet<InstalledRecipe>();
  private enabled=new WeakMap<EnabledRecipe,EnabledLease>();
  private invocations=new WeakMap<InstalledInvocation,InvocationLease>();
  private listeners=new Set<(raw:string|null)=>void>();
  private offHost?:()=>void;
  constructor(private readonly host:InstalledRecipeHost){}
  subscribe(fn:(observed:string|null)=>void){
    if(!this.offHost)this.offHost=this.host.subscribe(raw=>this.emit(raw));
    this.listeners.add(fn);
    return ()=>{this.listeners.delete(fn);if(!this.listeners.size){this.offHost?.();this.offHost=undefined;}};
  }
  private emit(raw:string|null){for(const fn of [...this.listeners])try{fn(raw);}catch{/* observers cannot block a committed mutation */}}
  private raw(){return this.host.storage().getItem(INSTALLED_RECIPE_KEY);}
  private async sha(bytes:Uint8Array){const value=await this.host.digest(bytes);if(!digestPattern.test(value))throw unsupported();return value;}
  private async verified(owner:()=>boolean,signal:AbortSignal){
    needCurrent(owner,signal);const snapshot=parseSnapshot(this.raw());
    for(const entry of snapshot.entries){if(await this.sha(enc.encode(entry.manifest))!==entry.fingerprint)throw malformed();needCurrent(owner,signal);}
    if(this.raw()!==snapshot.raw)throw stale();needCurrent(owner,signal);return snapshot;
  }
  private lock<T>(owner:()=>boolean,fn:(signal:AbortSignal)=>Promise<T>,signal?:AbortSignal){
    needCurrent(owner,signal);
    const deadline=AbortSignal.timeout(8000),combined=signal?AbortSignal.any([deadline,signal]):deadline;
    return this.host.lock(async()=>{needCurrent(owner,combined);return fn(combined);},combined);
  }
  private issue(snapshot:Snapshot){for(const e of snapshot.entries)this.records.add(e);return snapshot.entries;}
  async list(owner:()=>boolean){return this.lock(owner,async signal=>this.issue(await this.verified(owner,signal)));}
  /** Bounded exact UTF-8 source bytes are hashed before canonicalization. The
   * recorded original source digest/label is provenance, NOT a signature. */
  async review(raw:string|Uint8Array,kind:SourceKind,label:string,owner:()=>boolean):Promise<InstallReview>{
    needCurrent(owner);
    if(!['file','paste'].includes(kind)||typeof raw==='string'&&/[\uD800-\uDFFF]/u.test(raw))throw malformed();
    if(typeof raw!=='string'&&!(raw instanceof Uint8Array))throw malformed();
    if(raw.length>MAX_MANIFEST)throw Error('Choose a local recipe manifest of at most 2 KiB.');
    const original=typeof raw==='string'?enc.encode(raw):new Uint8Array(raw);
    if(!original.length||original.byteLength>MAX_MANIFEST)throw Error('Choose a local recipe manifest of at most 2 KiB.');
    const plugin=parseLocalTextRecipe(new TextDecoder('utf-8',{fatal:true}).decode(original));
    if(!versionPattern.test(plugin.version))throw Error('Installed recipe versions must use canonical numeric major.minor.patch.');
    const manifest=canonicalLocalTextRecipe(plugin),rawFingerprint=await this.sha(original),fingerprint=await this.sha(enc.encode(manifest));
    needCurrent(owner);
    const review=Object.freeze({plugin,manifest,fingerprint,rawFingerprint,sourceKind:kind,sourceLabel:kind==='paste'?'Pasted recipe':sourceName(label)});
    this.reviews.set(review,{owner});return review;
  }
  discard(review:InstallReview|undefined){if(review)this.reviews.delete(review);}
  private persist(snapshot:Snapshot,entries:readonly InstalledRecipe[],owner:()=>boolean,signal:AbortSignal){
    const revision=snapshot.revision+1;if(!Number.isSafeInteger(revision)||entries.length>MAX_ENTRIES)throw Error('Installed recipe inventory limit reached.');
    const raw=encodeSnapshot(revision,entries);
    if(enc.encode(raw).length>MAX_BYTES)throw Error('Installed recipe inventory exceeds 64 KiB.');
    // Same-origin cooperative writers hold the same exclusive lock. Refuse
    // an observed out-of-band change instead of silently overwriting it.
    const storage=this.host.storage();needCurrent(owner,signal);
    if(storage.getItem(INSTALLED_RECIPE_KEY)!==snapshot.raw)throw stale();needCurrent(owner,signal);
    storage.setItem(INSTALLED_RECIPE_KEY,raw);
    if(storage.getItem(INSTALLED_RECIPE_KEY)!==raw){this.emit(storage.getItem(INSTALLED_RECIPE_KEY));throw stale();}
    this.emit(raw);
    const next=parseSnapshot(raw);return this.issue(next);
  }
  async install(review:InstallReview,owner:()=>boolean){
    const receipt=this.reviews.get(review);if(!receipt)throw stale();this.reviews.delete(review);
    const current=()=>owns(owner)&&owns(receipt.owner);
    return this.lock(current,async signal=>{
      const snapshot=await this.verified(current,signal);
      if(snapshot.entries.some(row=>identity(row.plugin)===identity(review.plugin)||row.fingerprint===review.fingerprint))
        throw Error('This name and version or definition fingerprint is already installed. Remove the reviewed installation first.');
      if(snapshot.entries.length>=MAX_ENTRIES)throw Error('At most 16 recipes can be installed.');
      const entry=Object.freeze({...recordData({generation:snapshot.revision+1,disabled:false,manifest:review.manifest,fingerprint:review.fingerprint,rawFingerprint:review.rawFingerprint,sourceKind:review.sourceKind,sourceLabel:review.sourceLabel}),plugin:review.plugin});
      return this.persist(snapshot,[...snapshot.entries,entry],current,signal);
    });
  }
  /** Exact currently issued record, not a name, hash, or stale copied row. */
  matches(record:InstalledRecipe,observed?:string|null){
    try{return this.records.has(record)&&parseSnapshot(observed===undefined?this.raw():observed).entries.some(e=>same(e,record));}catch{return false;}
  }
  private requireRecord(snapshot:Snapshot,record:InstalledRecipe){if(!this.records.has(record)||!snapshot.entries.some(row=>same(row,record)))throw stale();}
  private mutate(record:InstalledRecipe,owner:()=>boolean,mode:'disable'|'restore'|'remove'){
    return this.lock(owner,async signal=>{
      const snapshot=await this.verified(owner,signal);this.requireRecord(snapshot,record);
      if(mode==='disable'&&record.disabled||mode==='restore'&&!record.disabled)throw stale();
      const entries=snapshot.entries.flatMap(e=>!same(e,record)?[e]:mode==='remove'?[]:[Object.freeze({...e,generation:snapshot.revision+1,disabled:mode==='disable'})]);
      return this.persist(snapshot,entries,owner,signal);
    });
  }
  disable(record:InstalledRecipe,owner:()=>boolean){return this.mutate(record,owner,'disable');}
  restore(record:InstalledRecipe,owner:()=>boolean){return this.mutate(record,owner,'restore');}
  remove(record:InstalledRecipe,owner:()=>boolean){return this.mutate(record,owner,'remove');}
  /** Per-visit enable is volatile, and distinct from enable-state storage.
   * No input is available until an explicitly reviewed record is enabled. */
  async enable(record:InstalledRecipe,visitOwner:()=>boolean,approvedCurrent:()=>boolean=visitOwner){
    const current=()=>owns(visitOwner)&&owns(approvedCurrent);
    return this.lock(current,async signal=>{
      const snapshot=await this.verified(current,signal);this.requireRecord(snapshot,record);if(record.disabled)throw stale();
      needCurrent(current,signal);if(!this.matches(record))throw stale();
      const enabled=Object.freeze({record}),lease:EnabledLease={record,owner:visitOwner,retired:false,off:()=>{}};
      this.enabled.set(enabled,lease);
      lease.off=this.subscribe(raw=>{if(!this.matches(record,raw)||!this.matches(record)||!owns(visitOwner))this.unload(enabled);});
      if(!this.enabledCurrent(enabled)){this.unload(enabled);throw stale();}return enabled;
    });
  }
  unload(enabled:EnabledRecipe|undefined){const lease=enabled&&this.enabled.get(enabled);if(lease&&!lease.retired){lease.retired=true;if(lease.active)this.invocations.delete(lease.active);lease.active=undefined;lease.off();}}
  enabledCurrent(enabled:EnabledRecipe){
    const lease=this.enabled.get(enabled);if(!lease||lease.retired)return false;
    if(!owns(lease.owner)||!this.matches(lease.record)){this.unload(enabled);return false;}return true;
  }
  prepare(enabled:EnabledRecipe,input:string):InstalledInvocation{
    if(!this.enabledCurrent(enabled))throw stale();validateLocalTextInput(input);
    const lease=this.enabled.get(enabled)!;if(lease.active)this.cancel(lease.active);
    const inv=Object.freeze({plugin:enabled.record.plugin,input,installation:enabled.record});
    this.invocations.set(inv,{enabled,used:false});lease.active=inv;return inv;
  }
  cancel(invocation:InstalledInvocation|undefined){if(invocation){const receipt=this.invocations.get(invocation),lease=receipt&&this.enabled.get(receipt.enabled);if(lease?.active===invocation)lease.active=undefined;this.invocations.delete(invocation);}}
  private consume(invocation:InstalledInvocation){
    const receipt=this.invocations.get(invocation);if(!receipt||receipt.used||!this.enabledCurrent(receipt.enabled))throw stale();
    const lease=this.enabled.get(receipt.enabled)!;if(lease.active!==invocation)throw stale();
    receipt.used=true;lease.active=undefined;return receipt.enabled;
  }
  private execute(record:InstalledRecipe,invocation:LocalTextInvocation,current:()=>boolean,signal?:AbortSignal){
    return this.lock(current,async bound=>{
      const snapshot=await this.verified(current,bound);this.requireRecord(snapshot,record);
      if(record.disabled||invocation.plugin!==record.plugin||!this.matches(record))throw stale();
      needCurrent(current,bound);validateLocalTextInput(invocation.input);
      const result=applyLocalTextRecipe(invocation);
      needCurrent(current,bound);if(!this.matches(record))throw stale();return result;
    },signal);
  }
  run(invocation:InstalledInvocation,signal:AbortSignal,owner:()=>boolean){
    const enabled=this.consume(invocation);return this.execute(enabled.record,invocation,()=>owns(owner)&&this.enabledCurrent(enabled),signal);
  }
  transfer(invocation:InstalledInvocation):TransferredInstalledRecipe{
    const enabled=this.consume(invocation),record=enabled.record;
    const item=Object.freeze({plugin:record.plugin,input:invocation.input,installation:record});
    transfers.set(item,{catalog:this,record,used:false,retired:false});return item;
  }
  runTransfer(item:TransferredInstalledRecipe,signal:AbortSignal,current:()=>boolean){
    const lease=transfers.get(item);if(!lease||lease.catalog!==this||lease.used||!installedTransferCurrent(item))throw stale();
    lease.used=true;return this.execute(lease.record,item,()=>owns(current)&&installedTransferCurrent(item),signal);
  }
}
export function isInstalledTransfer(item:unknown):item is TransferredInstalledRecipe{return !!item&&typeof item==='object'&&transfers.has(item as TransferredInstalledRecipe);}
export function installedTransferCurrent(item:TransferredInstalledRecipe){const receipt=transfers.get(item);
  if(!receipt||receipt.retired)return false;
  if(!receipt.catalog.matches(receipt.record)){receipt.retired=true;return false;}return true;
}
export function watchInstalledTransfer(item:TransferredInstalledRecipe,retire:()=>void){
  const receipt=transfers.get(item);if(!receipt||!installedTransferCurrent(item)){retire();return ()=>{};}
  return receipt.catalog.subscribe(raw=>{
    if(!receipt.catalog.matches(receipt.record,raw)||!installedTransferCurrent(item)){receipt.retired=true;retire();}
  });
}
export function executeInstalledTransfer(item:TransferredInstalledRecipe,signal:AbortSignal,current:()=>boolean){
  const receipt=transfers.get(item);if(!receipt)throw stale();return receipt.catalog.runTransfer(item,signal,current);
}
export function installationDisclosure(record:InstalledRecipe){return Object.freeze({...recordData(record),name:record.plugin.name,version:record.plugin.version,steps:record.plugin.steps,
  provenance:'Local source label and recorded SHA-256; publisher and source label unverified. Not a signature.'});}
let browserCatalog:InstalledRecipeInventory|undefined;
export function installedRecipeInventory(){
  if(!browserCatalog)browserCatalog=new InstalledRecipeInventory({
    storage:()=>{if(!globalThis.isSecureContext||!globalThis.localStorage)throw unsupported();return localStorage;},
    digest:async bytes=>{if(!globalThis.isSecureContext||!globalThis.crypto?.subtle)throw unsupported();return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(bytes))),b=>b.toString(16).padStart(2,'0')).join('');},
    lock:async (work,signal)=>{if(!globalThis.isSecureContext||!navigator.locks?.request||!crypto?.subtle)throw unsupported();return navigator.locks.request(LOCK,{mode:'exclusive',signal},async()=>work());},
    subscribe:fn=>{const changed=(event:StorageEvent)=>{if((event.key===INSTALLED_RECIPE_KEY||event.key===null)&&event.storageArea===localStorage)fn(event.key===null?null:event.newValue);};window.addEventListener('storage',changed);return ()=>window.removeEventListener('storage',changed);},
  });return browserCatalog;
}
