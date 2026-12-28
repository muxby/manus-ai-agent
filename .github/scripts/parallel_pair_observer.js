// Exact read-through fixture for one owned disposable installed page.
// Executed only as a WebDriver script body; no application/source imports.
"use strict";
const fixtureKey = "__manusNativeParallelPairProofV1";
const action = arguments[0];
const own = (object, key) => Object.getOwnPropertyDescriptor(object, key);
const exactDescriptor = (a, b) => !!a && !!b && a.value === b.value &&
  a.configurable === b.configurable && a.enumerable === b.enumerable && a.writable === b.writable;
if (action === "snapshot" || action === "restore") {
  const entry = own(window, fixtureKey);
  if (!entry || !entry.value || typeof entry.value[action] !== "function") return null;
  return entry.value[action]();
}
if (action !== "install" || own(window, fixtureKey)) return false;
const asset = arguments[1], mode = arguments[2];
if (typeof asset !== "string" || !/^\/assets\/parallelTextWorker-[A-Za-z0-9_-]{6,40}\.js$/.test(asset) ||
    !["module", "explicit-classic", "implicit-classic"].includes(mode) ||
    location.protocol !== "tauri:" || location.host !== "localhost") return false;
const old = own(window, "Worker"), NativeWorker = old?.value;
if (!old || !old.writable || !old.configurable || typeof NativeWorker !== "function" ||
    !NativeWorker.prototype || typeof NativeWorker.prototype.postMessage !== "function" ||
    typeof NativeWorker.prototype.terminate !== "function") return false;
const nativePost = NativeWorker.prototype.postMessage, nativeTerminate = NativeWorker.prototype.terminate;
const nativeAdd = EventTarget.prototype.addEventListener, nativeRemove = EventTarget.prototype.removeEventListener;
const input = "  alpha-native-pair  \n beta-native-pair\n  alpha-native-pair  ";
const outputs = ["alpha-native-pair beta-native-pair alpha-native-pair", "  alpha-native-pair  \n beta-native-pair"];
const names = ["manus-parallel-first", "manus-parallel-second"];
const branches = ["first", "second"], operations = ["NormalizeWhitespace", "DeduplicateLines"];
const counts = {worker_pairs:0, created_native_workers:0, prepare_posts:0, trusted_ready_events:0,
  start_posts:0, trusted_result_events:0, native_terminate_calls_successful:0,
  exact_inputs:0, exact_outputs:0, observer_violations:0};
let current = null, proxy, marker;
const all = [];
const bad = () => { counts.observer_violations = Math.min(32, counts.observer_violations+1); };
const review = operation => { try { operation(); } catch { bad(); } };
const exactFields = (value, keys) => {
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return null;
  const fields = Object.getOwnPropertyDescriptors(value), names = Reflect.ownKeys(fields);
  if (names.length !== keys.length || !keys.every(k => Object.hasOwn(fields,k) &&
      fields[k].enumerable && Object.hasOwn(fields[k],"value"))) return null;
  return Object.fromEntries(keys.map(k => [k, fields[k].value]));
};
const check = condition => { if (!condition) throw Error("fixture observation"); };
const identify = (slot, data) => {
  check(data && data.branch === branches[slot.i] && data.operation === operations[slot.i] &&
    typeof data.token === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(data.token));
  if (!slot.token) slot.token = data.token;
  check(slot.token === data.token);
  if (!slot.pair.token) slot.pair.token = data.token;
  check(slot.pair.token === data.token);
};
const both = (pair, field) => pair.slots.length === 2 && pair.slots.every(slot => slot[field]);
const observePost = (slot, args) => {
  check(args.length === 1 && !slot.terminated);
  const message = args[0];
  const kind = own(message,"kind")?.value;
  if (kind === "prepare") {
    const data = exactFields(message,["kind","token","branch","operation","text"]);
    identify(slot,data);
    check(slot.pair.slots.length === 2 && !slot.prepared && !slot.started && data.text === input);
    slot.prepared = true; counts.prepare_posts++; counts.exact_inputs++;
  } else if (kind === "start") {
    const data = exactFields(message,["kind","token","branch","operation"]);
    identify(slot,data);
    check(both(slot.pair,"ready") && !slot.started);
    slot.started = true; counts.start_posts++;
  } else throw Error("fixture phase");
};
const observeMessage = (slot,event) => {
  check(event.isTrusted === true && event.target === slot.worker && event.currentTarget === slot.worker && !slot.terminated);
  const message = event.data, kind = own(message,"kind")?.value;
  if (kind === "ready") {
    const data = exactFields(message,["kind","token","branch","operation"]); identify(slot,data);
    check(slot.prepared && !slot.ready && !slot.started);
    slot.ready = true; counts.trusted_ready_events++;
  } else if (kind === "result") {
    const data = exactFields(message,["kind","token","branch","operation","output"]); identify(slot,data);
    check(both(slot.pair,"started") && !slot.result && data.output === outputs[slot.i]);
    slot.result = true; counts.trusted_result_events++; counts.exact_outputs++;
  } else throw Error("fixture event");
};
function matchesAsset(value) {
  if (!(value instanceof URL) || Object.getPrototypeOf(value) !== URL.prototype) return false;
  return value.href === "tauri://localhost"+asset && value.protocol === "tauri:" &&
    value.host === "localhost" && !value.search && !value.hash && !value.username && !value.password;
}
function watch(worker, index) {
  check(worker instanceof NativeWorker && Object.getPrototypeOf(worker) === NativeWorker.prototype &&
    !all.some(slot=>slot.worker===worker) && !own(worker,"postMessage") && !own(worker,"terminate"));
  if (index===0) {
    check((current===null || both(current,"terminated")) && counts.worker_pairs<2);
    current={slots:[],token:null};counts.worker_pairs++;
  } else check(current && current.slots.length===1 && current.slots[0].i===0 && !current.slots[0].terminated);
  const slot={worker,i:index,pair:current,token:null,prepared:false,ready:false,started:false,result:false,terminated:false};
  current.slots.push(slot);all.push(slot);counts.created_native_workers++;
  const postWrapper = function(...args) {
    // Invoke the real method exactly once, with unmodified receiver/arguments.
    // Record successful sends only; observing never prevents or changes them.
    let answer;
    try { answer=Reflect.apply(nativePost,this,args); }
    catch(error) { bad(); throw error; }
    review(()=>{check(this===worker);observePost(slot,args);});
    return answer;
  };
  const terminateWrapper = function(...args) {
    let answer;
    try { answer=Reflect.apply(nativeTerminate,this,args); }
    catch(error) { bad(); throw error; }
    review(()=>{
      check(this===worker && args.length===0 && !slot.terminated && both(slot.pair,"result"));
      slot.terminated=true;counts.native_terminate_calls_successful++;
    });
    return answer;
  };
  const listener = event => review(()=>observeMessage(slot,event));
  slot.postWrapper=postWrapper;slot.terminateWrapper=terminateWrapper;slot.listener=listener;
  Object.defineProperty(worker,"postMessage",{value:postWrapper,writable:true,configurable:true,enumerable:false});
  Object.defineProperty(worker,"terminate",{value:terminateWrapper,writable:true,configurable:true,enumerable:false});
  Reflect.apply(nativeAdd,worker,["message",listener]);
}
proxy = new Proxy(NativeWorker,{
  construct(target,args,newTarget) {
    let index=-1, isAsset=false, valid=false;
    // Inspect only this exact fixture's known constructor identity.
    review(()=>{
      const descriptor=args[1] && own(args[1],"name");
      index=descriptor && Object.hasOwn(descriptor,"value") ? names.indexOf(descriptor.value) : -1;
      isAsset=matchesAsset(args[0]);
      if(index<0) { if(isAsset)bad(); return; }
      const keys=mode==="implicit-classic"?["name"]:["name","type"];
      const options=exactFields(args[1],keys);
      valid=target===NativeWorker && newTarget===proxy && args.length===2 && isAsset &&
        !!options && options.name===names[index] &&
        (mode==="implicit-classic" || options.type===(mode==="module"?"module":"classic"));
      check(valid);
    });
    // Reflect.construct always calls the real native Worker once. Other
    // constructors are untouched; no substituted contexts or fake messages.
    let worker;
    try { worker=Reflect.construct(target,args,newTarget===proxy?target:newTarget); }
    catch(error) { if(index>=0)bad(); throw error; }
    if(index>=0 && valid) review(()=>watch(worker,index));
    return worker;
  }
});
const owned=()=>exactDescriptor(own(window,"Worker"),{...old,value:proxy}) &&
  own(window,fixtureKey)?.value===marker;
const snapshot=()=>owned()?Object.freeze({...counts}):null;
const restore=()=>{
  if(!owned() || all.some(slot=>!slot.terminated ||
    own(slot.worker,"postMessage")?.value!==slot.postWrapper ||
    own(slot.worker,"terminate")?.value!==slot.terminateWrapper)) return false;
  try {
    for(const slot of all){
      Reflect.apply(nativeRemove,slot.worker,["message",slot.listener]);
      delete slot.worker.postMessage;delete slot.worker.terminate;
      slot.token=null;slot.pair.token=null;
    }
    Object.defineProperty(window,"Worker",old);delete window[fixtureKey];
    return exactDescriptor(own(window,"Worker"),old)&&!own(window,fixtureKey);
  } catch { return false; }
};
marker=Object.freeze({snapshot,restore});
try {
  Object.defineProperty(window,fixtureKey,{value:marker,writable:false,enumerable:false,configurable:true});
  Object.defineProperty(window,"Worker",{...old,value:proxy});
  if(!owned())throw Error("fixture owner");
  return true;
} catch {
  if(own(window,"Worker")?.value===proxy)Object.defineProperty(window,"Worker",old);
  if(own(window,fixtureKey)?.value===marker)delete window[fixtureKey];
  return false;
}
