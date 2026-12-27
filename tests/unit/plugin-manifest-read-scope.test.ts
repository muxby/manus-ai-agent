import { describe,expect,it,vi } from 'vitest';
import { PluginManifestReadScope } from '../../src/lib/pluginManifestReadScope';
import { ManifestReviewExpiredError, PLUGIN_INVENTORY_KEY, readPluginManifest, saveManifest } from '../../src/lib/pluginInventory';

const metadata={name:'Synthetic local manifest',version:'1.2.3',description:'A local-only fixture.'};
const file=()=>new File([JSON.stringify({...metadata,entryPoint:'ignored.js',permissions:['ignored']})],'manifest.json',{type:'application/json'});
function held<T>(){let release!:(value:T)=>void;const promise=new Promise<T>(done=>{release=done;});return {promise,release};}
const buffer=()=>{
  const raw=new TextEncoder().encode(JSON.stringify(metadata)).buffer;
  if(!(raw instanceof ArrayBuffer))throw Error('Synthetic TextEncoder must return an ordinary ArrayBuffer.');
  return raw;
};

describe('isolated single-manifest read lifetime',()=>{
  it('holds one exact file/owner lease until real settlement; cancellation is not release',()=>{
    const scope=new PluginManifestReadScope(),ownerA={},ownerB={},a=file(),b=file(),changes:boolean[]=[];
    const off=scope.subscribe(()=>changes.push(scope.busy()));
    const lease=scope.begin(ownerA,a)!;expect(lease.owner).toBe(ownerA);expect(lease.file).toBe(a);expect(scope.current(lease)).toBe(true);
    expect(scope.begin(ownerB,b)).toBeUndefined();expect(scope.cancel(lease)).toBe(true);expect(lease.controller.signal.aborted).toBe(true);
    expect(scope.current(lease)).toBe(false);expect(scope.busy()).toBe(true);expect(scope.begin(ownerB,b)).toBeUndefined();
    expect(scope.cancel(lease)).toBe(false);expect(scope.finish(lease)).toBe(true);expect(scope.busy()).toBe(false);
    const fresh=scope.begin(ownerB,b)!;expect(scope.current(fresh)).toBe(true);expect(scope.finish(lease)).toBe(false);expect(scope.cancel(lease)).toBe(false);
    expect(scope.current(fresh)).toBe(true);expect(scope.finish(fresh)).toBe(true);expect(changes).toEqual([true,false,true,false]);off();
  });
  it('does not grant a reentrant observer an extra read or let observer failure strand a lease',()=>{
    const scope=new PluginManifestReadScope();let nested:unknown;const owner={},chosen=file();
    const off=scope.subscribe(()=>{if(scope.busy()){nested=scope.begin({},file());throw Error('Synthetic observer failure');}});
    const lease=scope.begin(owner,chosen)!;expect(nested).toBeUndefined();expect(scope.current(lease)).toBe(true);
    expect(scope.finish(lease)).toBe(true);expect(scope.busy()).toBe(false);off();
  });
  it.each(['name','size','arrayBuffer'] as const)('retires the selected file before actual read when %s getter cancels',async property=>{
    const selected=file(),controller=new AbortController(),read=vi.fn(async()=>buffer());
    const name=selected.name,size=selected.size;
    Object.defineProperty(selected,'arrayBuffer',{configurable:true,value:read});
    Object.defineProperty(selected,property,{configurable:true,get(){controller.abort();return property==='name'?name:property==='size'?size:read;}});
    await expect(readPluginManifest(selected,controller.signal)).rejects.toMatchObject({name:'AbortError'});expect(read).not.toHaveBeenCalled();
  });
  it('suppresses and clears a late cancelled selected read while preserving the existing valid parse',async()=>{
    const chosen=file(),scope=new PluginManifestReadScope(),attempt=scope.begin({},chosen)!;
    const pending=held<ArrayBuffer>(),raw=buffer(),read=vi.spyOn(chosen,'arrayBuffer').mockReturnValue(pending.promise);
    const result=readPluginManifest(attempt.file,attempt.controller.signal);expect(read).toHaveBeenCalledOnce();
    scope.cancel(attempt);expect(scope.busy()).toBe(true);expect(scope.begin({},file())).toBeUndefined();
    pending.release(raw);await expect(result).rejects.toMatchObject({name:'AbortError'});
    expect(new Uint8Array(raw).every(value=>value===0)).toBe(true);expect(scope.finish(attempt)).toBe(true);
    expect(await readPluginManifest(file())).toEqual(metadata);expect(await readPluginManifest(file(),new AbortController().signal)).toEqual(metadata);
  });
});


describe('manifest read and metadata save exact reentrant receipts',()=>{
  it('rechecks the exact lease following an aborted-signal getter',()=>{
    const scope=new PluginManifestReadScope(),old=scope.begin({},file())!;
    let replacement:ReturnType<PluginManifestReadScope['begin']>;
    Object.defineProperty(old.controller.signal,'aborted',{configurable:true,get(){
      scope.finish(old);replacement=scope.begin({},file());return false;
    }});
    expect(scope.current(old)).toBe(false);expect(replacement).toBeDefined();
    expect(scope.current(replacement!)).toBe(true);expect(scope.finish(old)).toBe(false);
    expect(scope.finish(replacement!)).toBe(true);
  });
  const fresh={name:'Another local reference',version:'2.0.0',description:'Exact reviewed metadata.'};
  const initial=JSON.stringify({version:1,entries:[metadata]});
  for(const phase of ['read','setter-getter'] as const)it(`does not write if review retires during ${phase}`,()=>{
    let current=true,reads=0,writes=0,getter=0,raw=initial;
    const storage={
      getItem(key:string){expect(key).toBe(PLUGIN_INVENTORY_KEY);reads++;if(phase==='read')current=false;return raw;},
      get setItem(){getter++;if(phase==='setter-getter')current=false;return function(this:unknown,key:string,value:string){
        expect(this).toBe(storage);expect(key).toBe(PLUGIN_INVENTORY_KEY);writes++;raw=value;
      };},
    } as unknown as Storage;
    expect(()=>saveManifest(storage,fresh,()=>current)).toThrow(ManifestReviewExpiredError);
    expect({reads,writes,getter,raw}).toEqual({reads:1,writes:0,getter:1,raw:initial});
  });
  it('uses one bounded inventory read and one correctly bound write only after the exact review guard',()=>{
    let current=true,reads=0,writes=0,checks=0,raw=initial;
    const storage={
      getItem(key:string){expect(key).toBe(PLUGIN_INVENTORY_KEY);reads++;return raw;},
      get setItem(){return function(this:unknown,key:string,value:string){
        expect(this).toBe(storage);expect(key).toBe(PLUGIN_INVENTORY_KEY);writes++;raw=value;
      };},
    } as unknown as Storage;
    expect(saveManifest(storage,fresh,()=>{checks++;return current;})).toEqual([metadata,fresh]);
    expect({reads,writes,checks}).toEqual({reads:1,writes:1,checks:1});
    expect(JSON.parse(raw)).toEqual({version:1,entries:[metadata,fresh]});
    current=false;
    const before=raw;
    expect(()=>saveManifest(storage,{...fresh,version:'2.0.1'},()=>current)).toThrow(ManifestReviewExpiredError);
    expect(writes).toBe(1);expect(raw).toBe(before);
  });
});
