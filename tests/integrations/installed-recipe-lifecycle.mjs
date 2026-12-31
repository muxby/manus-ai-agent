// Deterministic shared-storage/exclusive-lock race fixture with real SHA-256.
// Not a browser Web Locks/native proof. Node 24+: --experimental-transform-types.
import {registerHooks} from 'node:module';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
registerHooks({resolve(spec,ctx,next){
 if(ctx.parentURL?.includes('/src/agent-core/plugins/')&&['./localTextRecipeDefinition','../../lib/unambiguousLocalJson'].includes(spec))return next(spec+'.ts',ctx);
 return next(spec,ctx);
}});
const {InstalledRecipeInventory,INSTALLED_RECIPE_KEY,isInstalledTransfer,installedTransferCurrent,watchInstalledTransfer,executeInstalledTransfer}=await import('../../src/agent-core/plugins/installedTextRecipes.ts');
const recipe=(name='Reviewed counter',version='1.0.0')=>({format:'local-text/v1',name,version,steps:['count-words']});
const raw=(name,version)=>JSON.stringify(recipe(name,version),null,2);
const sha=(bytes)=>createHash('sha256').update(bytes).digest('hex');
const live=()=>true,signal=()=>new AbortController().signal;
class Hub{
 value=null;tail=Promise.resolve();listeners=new Map();writes=0;lockCalls=0;
 lock(work,signal){this.lockCalls++;const p=this.tail.then(()=>{signal.throwIfAborted();return work();});this.tail=p.catch(()=>{});return p;}
 host(name,{lock=true,hash=true}={}){
   const listeners=new Set();this.listeners.set(name,listeners);
   return {storage:()=>({getItem:key=>{assert.equal(key,INSTALLED_RECIPE_KEY);return this.value;},setItem:(key,value)=>{
     assert.equal(key,INSTALLED_RECIPE_KEY);this.value=value;this.writes++;
     for(const [other,sinks] of this.listeners)if(other!==name)for(const fn of [...sinks])fn(value);
   }}),lock:(fn,signal)=>lock?this.lock(fn,signal):Promise.reject(Error('Web Locks unavailable')),
   digest:async bytes=>{if(!hash)throw Error('SHA-256 unavailable');return sha(bytes);},subscribe:fn=>{listeners.add(fn);return ()=>listeners.delete(fn);}};
 }
 catalog(name,opts){return new InstalledRecipeInventory(this.host(name,opts));}
 hold(){let release;const wait=new Promise(r=>{release=r});this.lock(()=>wait,signal());return release;}
 observe(name,value){for(const fn of [...this.listeners.get(name)])fn(value);}
 data(){return JSON.parse(this.value);}
}
async function add(c,name='Reviewed counter',version='1.0.0'){const review=await c.review(raw(name,version),'paste','ignored',live);return (await c.install(review,live)).find(x=>x.plugin.name===name);}
test('exact raw and canonical SHA-256/provenance, install is explicit and new visit must enable before exact local run',async()=>{
 const h=new Hub(),a=h.catalog('a'),bytes=Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from(raw())]);
 const review=await a.review(bytes,'file','../private/path.json',live);assert.equal(review.rawFingerprint,sha(bytes));assert.equal(review.fingerprint,sha(JSON.stringify(recipe())));
 assert.equal(review.sourceLabel,'Local recipe file');assert.equal(h.value,null);await assert.rejects(a.install({...review},live));
 const [record]=await a.install(review,live);assert.equal(h.data().entries[0].manifest,JSON.stringify(recipe()));assert.equal(h.data().entries[0].rawFingerprint,sha(bytes));
 await assert.rejects(a.install(review,live));await assert.rejects(a.enable({...record},live));
 const enabled=await a.enable(record,live),one=a.prepare(enabled,'PRIVATE alpha beta gamma');
 assert.throws(()=>a.run({...one},signal(),live));assert.equal(await a.run(one,signal(),live),'4');assert.throws(()=>a.run(one,signal(),live));
 assert.ok(!h.value.includes('PRIVATE')&&!h.value.includes('path.json'));const b=h.catalog('reload');
 assert.equal(b.enabledCurrent(enabled),false);const fresh=(await b.list(live))[0];const newEnable=await b.enable(fresh,live);assert.equal(await b.run(b.prepare(newEnable,'a b'),signal(),live),'2');
});
test('malformed, duplicate or extra metadata and noncanonical versions are refused before storage; collision no replace',async()=>{
 const h=new Hub(),a=h.catalog('a'),before=h.value;
 for(const content of [raw().replace('"name":','"name":"other","name":'),JSON.stringify({...recipe(),entry:'exec.js'}),JSON.stringify({...recipe(),permissions:['network']}),JSON.stringify({...recipe(),steps:['download']}),raw('Reviewed counter','01.0.0'),'x'.repeat(2049)])await assert.rejects(a.review(content,'paste','',live));
 assert.equal(h.value,before);await add(a);const saved=h.value;
 for(const name of ['Reviewed counter','reviewed counter']){const r=await a.review(raw(name),'paste','',live);await assert.rejects(a.install(r,live),/already installed/);assert.equal(h.value,saved);}
});
test('concurrent two-tab distinct installs serialize without loss; immutable disable/restore/remove generations reject stale record',async()=>{
 const h=new Hub(),a=h.catalog('a'),b=h.catalog('b');const aa=await a.review(raw('Alpha'),'paste','',live),bb=await b.review(raw('Beta'),'paste','',live);
 await Promise.all([a.install(aa,live),b.install(bb,live)]);assert.equal(h.data().entries.length,2);assert.equal(h.data().revision,2);
 const ar=(await a.list(live)).find(x=>x.plugin.name==='Alpha'),br=(await b.list(live)).find(x=>x.plugin.name==='Alpha');
 const disabled=(await a.disable(ar,live)).find(x=>x.plugin.name==='Alpha');assert.equal(disabled.disabled,true);assert.ok(disabled.generation>ar.generation);
 await assert.rejects(b.enable(br,live));await assert.rejects(b.remove(br,live));
 const restored=(await a.restore(disabled,live)).find(x=>x.plugin.name==='Alpha');assert.equal(restored.disabled,false);assert.ok(restored.generation>disabled.generation);
 await a.remove(restored,live);const reinstalled=await add(b,'Alpha');assert.ok(reinstalled.generation>restored.generation);await assert.rejects(a.enable(restored,live));
});
test('installed transfer is identity-bound, independent from unloaded visit, reviewed once and never persists input/output',async()=>{
 const h=new Hub(),a=h.catalog('a'),record=await add(a),enabled=await a.enable(record,live);
 const replaced=a.prepare(enabled,'old');const inv=a.prepare(enabled,'PRIVATE one two three');assert.throws(()=>a.transfer(replaced));
 const transfer=a.transfer(inv);assert.equal(isInstalledTransfer(transfer),true);assert.equal(isInstalledTransfer({...transfer}),false);assert.throws(()=>executeInstalledTransfer({...transfer},signal(),live));
 a.unload(enabled);assert.equal(installedTransferCurrent(transfer),true);assert.equal(await executeInstalledTransfer(transfer,signal(),live),'4');
 assert.throws(()=>executeInstalledTransfer(transfer,signal(),live));assert.ok(!h.value.includes('PRIVATE'));
 await a.disable(record,live);assert.equal(installedTransferCurrent(transfer),false);
});
test('real generation revocation observed across host subscribers retires pending transfer before any output',async()=>{
 const h=new Hub(),a=h.catalog('a'),b=h.catalog('b'),rec=await add(a),enabled=await a.enable(rec,live),transfer=a.transfer(a.prepare(enabled,'private input'));
 let retired=0;const off=watchInstalledTransfer(transfer,()=>{retired++;});
 await b.disable((await b.list(live))[0],live);assert.equal(retired,1);assert.equal(a.enabledCurrent(enabled),false);assert.equal(installedTransferCurrent(transfer),false);
 assert.throws(()=>executeInstalledTransfer(transfer,signal(),live));off();
});
test('queued disable takes exclusive lock before installed execution; canceled owner cannot commit a review',async()=>{
 const h=new Hub(),a=h.catalog('a'),b=h.catalog('b'),rec=await add(a),recordB=(await b.list(live))[0],enabled=await a.enable(rec,live),transfer=a.transfer(a.prepare(enabled,'private input'));
 const release=h.hold(),disable=b.disable(recordB,live),run=assert.rejects(executeInstalledTransfer(transfer,signal(),live));release();await disable;await run;
 let owner=true;const rev=await a.review(raw('Next'),'paste','',()=>owner),release2=h.hold(),install=assert.rejects(a.install(rev,()=>owner));owner=false;release2();await install;
 assert.equal(h.data().entries.length,1);assert.equal(h.data().entries[0].disabled,true);
});
test('observed ABA even when actual bytes were restored irreversibly retires enabled and transferred handles',async()=>{
 const h=new Hub(),a=h.catalog('a'),rec=await add(a),en=await a.enable(rec,live),item=a.transfer(a.prepare(en,'private')),saved=h.value;
 let retired=0;const off=watchInstalledTransfer(item,()=>{retired++;});h.observe('a',null);assert.equal(h.value,saved);assert.equal(retired,1);
 assert.equal(installedTransferCurrent(item),false);assert.equal(a.enabledCurrent(en),false);off();
});
test('absent locks/digests or tampered stored digest fail closed without altering storage',async()=>{
 const h=new Hub(),a=h.catalog('a'),rec=await add(a),noLock=h.catalog('noLock',{lock:false}),noHash=h.catalog('noHash',{hash:false});
 await assert.rejects(noLock.list(live));await assert.rejects(noHash.list(live));await assert.rejects(noHash.review(raw('Next'),'paste','',live));
 const bad=h.data();bad.entries[0].fingerprint='a'.repeat(64);h.value=JSON.stringify(bad);const saved=h.value,writes=h.writes;
 await assert.rejects(a.list(live));await assert.rejects(a.enable(rec,live));assert.equal(h.value,saved);assert.equal(h.writes,writes);
});
test('16-entry capacity, revision survives empty inventory, no stale generation resurrects',async()=>{
 const h=new Hub(),a=h.catalog('a');for(let i=0;i<16;i++)await add(a,'Recipe '+i);
 const r=await a.review(raw('Overflow'),'paste','',live),saved=h.value;await assert.rejects(a.install(r,live),/16 recipes/);assert.equal(h.value,saved);
 let rows=await a.list(live),old=rows[0];while(rows.length)rows=await a.remove(rows[0],live);
 assert.equal(h.data().entries.length,0);assert.equal(h.data().revision,32);const newer=await add(a,old.plugin.name);assert.equal(newer.generation,33);await assert.rejects(a.enable(old,live));
});
