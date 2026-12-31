import {useEffect,useRef,useState,type MouseEvent} from 'react';
import {handoffSelectedPlugin} from '../../agent-core/agentSelectedMcp';
import {installedRecipeInventory,installationDisclosure,type InstallReview,type InstalledRecipe,type EnabledRecipe,type InstalledInvocation} from '../../agent-core/plugins/installedTextRecipes';
import {trustedIntegrationClick} from '../../lib/integrationConfirmation';
import {exactSelectedDisclosure} from '../../lib/selectedIntegrationDisclosure';
const button='rounded-lg border border-border-subtle px-3 py-2 text-sm hover:bg-bg-tertiary disabled:opacity-40';
const inputClass='mt-1 w-full rounded-lg border border-border-subtle bg-bg-primary p-2 font-mono text-xs';
const asText=(value:unknown)=>JSON.stringify(value,null,2);
const installText=(review:InstallReview)=>asText({manifest:review.manifest,name:review.plugin.name,version:review.plugin.version,steps:review.plugin.steps,
  fingerprint:review.fingerprint,rawFingerprint:review.rawFingerprint,sourceKind:review.sourceKind,sourceLabel:review.sourceLabel,
  provenance:'Local SHA-256 digests; publisher and source label unverified. Not a signature.'});
const installedText=(record:InstalledRecipe)=>asText(installationDisclosure(record));
const invocationText=(inv:InstalledInvocation)=>asText({installation:installationDisclosure(inv.installation),input:inv.input});
export function InstalledTextPluginPanel({owns}:{owns:()=>boolean}){
  const [catalog]=useState(installedRecipeInventory),host=useRef<HTMLElement>(null),latest=useRef(owns);latest.current=owns;
  const mounted=useRef(true),version=useRef(0),loadVersion=useRef(0),busyRef=useRef(false),pendingPicker=useRef<number|undefined>(undefined);
  const visit=()=>mounted.current&&!document.hidden&&latest.current();
  const [entries,setEntries]=useState<readonly InstalledRecipe[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [source,setSource]=useState(''),sourceEl=useRef<HTMLTextAreaElement>(null),fileEl=useRef<HTMLInputElement>(null);
  const [review,setReview]=useState<InstallReview>(),reviewRef=useRef<InstallReview|undefined>(undefined),reviewEl=useRef<HTMLPreElement>(null);
  const [enableReview,setEnableReview]=useState<InstalledRecipe>(),enableReviewRef=useRef<InstalledRecipe|undefined>(undefined),enableReviewEl=useRef<HTMLPreElement>(null);
  const [enabled,setEnabled]=useState<EnabledRecipe>(),enabledRef=useRef<EnabledRecipe|undefined>(undefined);
  const [input,setInput]=useState(''),inputEl=useRef<HTMLTextAreaElement>(null),[result,setResult]=useState<string|null>(null);
  const [invocation,setInvocation]=useState<InstalledInvocation>(),invocationRef=useRef<InstalledInvocation|undefined>(undefined),invocationEl=useRef<HTMLPreElement>(null),runController=useRef<AbortController|undefined>(undefined);
  const controls=useRef(new Map<string,HTMLButtonElement>()),rows=useRef(new Map<InstalledRecipe,HTMLPreElement>());
  const keep=(key:string)=>(node:HTMLButtonElement|null)=>{if(node)controls.current.set(key,node);else controls.current.delete(key);};
  const trusted=(event:MouseEvent<HTMLButtonElement>,key:string)=>trustedIntegrationClick(event,controls.current.get(key)??null,host.current,visit);
  const exact=(element:HTMLElement|null,text:string,root:HTMLElement|null=host.current)=>host.current===root&&exactSelectedDisclosure(root,element,text);
  const clearInvocation=()=>{runController.current?.abort();runController.current=undefined;catalog.cancel(invocationRef.current);invocationRef.current=undefined;setInvocation(undefined);setResult(null);};
  const unload=()=>{clearInvocation();catalog.unload(enabledRef.current);enabledRef.current=undefined;setEnabled(undefined);setInput('');};
  const discardInstall=()=>{version.current++;pendingPicker.current=undefined;catalog.discard(reviewRef.current);reviewRef.current=undefined;setReview(undefined);if(fileEl.current)fileEl.current.value='';};
  const discardEnable=()=>{enableReviewRef.current=undefined;setEnableReview(undefined);};
  const showError=(e:unknown)=>{if(visit())setError(e instanceof Error?e.message:'Installed recipe operation refused.');};
  const refresh=async()=>{const stamp=++loadVersion.current;try{const next=await catalog.list(visit);if(visit()&&stamp===loadVersion.current)setEntries(next);}catch(e){if(visit()&&stamp===loadVersion.current){setEntries([]);showError(e);}}};
  const applyEntries=(next:readonly InstalledRecipe[])=>{if(visit()){loadVersion.current++;setEntries(next);}};
  const work=async(fn:()=>Promise<void>)=>{
    if(!visit()||busyRef.current)return;busyRef.current=true;setBusy(true);setError('');
    try{await fn();}catch(e){showError(e);}finally{busyRef.current=false;if(mounted.current)setBusy(false);}
  };
  useEffect(()=>{
    mounted.current=true;void refresh();
    const off=catalog.subscribe(raw=>{
      if(!mounted.current)return;
      const active=enabledRef.current,reviewed=enableReviewRef.current;
      if(active&&(!catalog.matches(active.record,raw)||!catalog.enabledCurrent(active)))unload();
      if(reviewed&&(!catalog.matches(reviewed,raw)||!catalog.matches(reviewed)))discardEnable();
      if(visit())void refresh();
    });
    const retire=()=>{discardInstall();discardEnable();unload();loadVersion.current++;};
    const hide=()=>{if(document.hidden)retire();else if(visit())void refresh();};
    document.addEventListener('visibilitychange',hide);window.addEventListener('pagehide',retire);
    return ()=>{mounted.current=false;version.current++;loadVersion.current++;pendingPicker.current=undefined;catalog.discard(reviewRef.current);
      runController.current?.abort();catalog.cancel(invocationRef.current);catalog.unload(enabledRef.current);off();document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',retire);};
  },[catalog]);
  const reviewSource=async(raw:string|Uint8Array,kind:'paste'|'file',label:string,stamp:number)=>{
    const live=()=>visit()&&stamp===version.current&&(kind==='file'||sourceEl.current?.value===raw);
    const next=await catalog.review(raw,kind,label,live);if(!live()){catalog.discard(next);return;}reviewRef.current=next;setReview(next);
  };
  const rowCurrent=(record:InstalledRecipe,node=rows.current.get(record)??null,root=host.current)=>visit()&&rows.current.get(record)===node&&catalog.matches(record)&&exact(node,installedText(record),root)&&rows.current.get(record)===node&&visit();
  const mutate=(event:MouseEvent<HTMLButtonElement>,record:InstalledRecipe,action:'disable'|'restore'|'remove')=>{
    const key=action+':'+record.generation,node=rows.current.get(record)??null,root=host.current;
    const live=()=>rowCurrent(record,node,root);if(!trusted(event,key)||!live())return;
    void work(async()=>{const next=await catalog[action](record,live);applyEntries(next);});
  };
  const runLive=(inv:InstalledInvocation,node=invocationEl.current,root=host.current)=>visit()&&invocationRef.current===inv&&!!enabledRef.current&&catalog.enabledCurrent(enabledRef.current)&&
    inputEl.current?.value===inv.input&&invocationEl.current===node&&exact(node,invocationText(inv),root)&&invocationEl.current===node&&invocationRef.current===inv&&visit();
  return <section ref={host} aria-label="Installed local text recipes" className="space-y-3 rounded-xl border border-border-subtle bg-bg-secondary p-5">
    <h2 className="text-xl font-bold">Installed local text recipes</h2>
    <p className="text-sm text-text-secondary">Install only local data-only recipes, not programs. Review their exact operations and SHA-256 fingerprints. Local source labels and publishers are unverified; a fingerprint is not a signature. At most 16 recipes, 2 KiB each.</p>
    <p className="text-xs text-text-tertiary">Stored definitions start inactive on every visit. Enable a reviewed installation, then approve each exact input. The allowlist stores no inputs, outputs or grants. Direct output is volatile. An explicitly sent selected-agent task may display its approved output in the existing session transcript; it does not send that input or output to a model or make it eligible for durable ordinary-chat recall.</p>
    <label className="block text-sm">Install recipe JSON<textarea ref={sourceEl} className={inputClass} rows={4} maxLength={2048} value={source}
      onChange={event=>{discardInstall();setSource(event.target.value);setError('');}}/></label>
    <div className="flex flex-wrap gap-2">
      <button type="button" ref={keep('paste')} className={button} disabled={busy||!source} onClick={event=>{
        if(!trusted(event,'paste')||sourceEl.current?.value!==source)return;discardInstall();const stamp=version.current;void work(()=>reviewSource(source,'paste','Pasted recipe',stamp));
      }}>Review pasted installation</button>
      <button type="button" ref={keep('file')} className={button} disabled={busy} onClick={event=>{
        if(!trusted(event,'file')||!fileEl.current)return;discardInstall();pendingPicker.current=version.current;fileEl.current.click();
      }}>Choose local recipe file</button>
      <input type="file" className="hidden" ref={fileEl} accept=".json,application/json" aria-label="Local recipe file" onChange={event=>{
        const stamp=pendingPicker.current,control=event.currentTarget;pendingPicker.current=undefined;
        if(!event.nativeEvent.isTrusted||control!==fileEl.current||stamp===undefined||stamp!==version.current||!visit())return;
        const files=control.files,count=files?.length,file=files?.item(0);control.value='';
        if(count!==1||!file||file.webkitRelativePath||file.size>2048||!file.size){setError('Choose one local JSON recipe of at most 2 KiB.');return;}
        void work(async()=>{const bytes=new Uint8Array(await file.arrayBuffer());if(visit()&&stamp===version.current)await reviewSource(bytes,'file',file.name,stamp);});
      }}/>
    </div>
    {review&&<div className="space-y-2 rounded-lg border border-border-subtle p-3" aria-label="Exact installation review">
      <pre ref={reviewEl} dir="ltr" tabIndex={0} className="max-h-56 overflow-auto break-all whitespace-break-spaces text-xs">{installText(review)}</pre>
      <button type="button" ref={keep('install')} className={button} disabled={busy} onClick={event=>{
        const node=reviewEl.current,root=host.current;
        const live=()=>visit()&&reviewRef.current===review&&reviewEl.current===node&&exact(node,installText(review),root)&&reviewEl.current===node&&reviewRef.current===review&&visit();
        if(!trusted(event,'install')||!live())return;void work(async()=>{try{applyEntries(await catalog.install(review,live));}finally{if(mounted.current&&reviewRef.current===review)discardInstall();}});
      }}>Install this reviewed recipe</button> <button type="button" className={button} onClick={discardInstall}>Discard installation review</button>
    </div>}
    <button type="button" className={button} disabled={busy} onClick={()=>{setError('');void refresh();}}>Refresh installed recipes</button>
    {!entries.length&&<p className="text-xs text-text-tertiary">No installed recipes in the current verified inventory.</p>}
    {entries.map(record=><div key={record.generation} aria-label={'Installed recipe '+record.plugin.name+' '+record.plugin.version} className="space-y-2 rounded-lg border border-border-subtle p-3">
      <p className="font-semibold">{record.plugin.name} · {record.plugin.version} · {record.disabled?'disabled':'installed, inactive until reviewed enable'}</p>
      <pre dir="ltr" tabIndex={0} ref={node=>{if(node)rows.current.set(record,node);else rows.current.delete(record);}} className="max-h-48 overflow-auto break-all whitespace-break-spaces text-xs">{installedText(record)}</pre>
      <div className="flex flex-wrap gap-2">
        {!record.disabled&&<button type="button" className={button} ref={keep('review:'+record.generation)} disabled={busy} onClick={event=>{
          if(!trusted(event,'review:'+record.generation)||!rowCurrent(record))return;unload();enableReviewRef.current=record;setEnableReview(record);
        }}>Review installed recipe</button>}
        {!record.disabled?<button type="button" className={button} ref={keep('disable:'+record.generation)} disabled={busy} onClick={event=>mutate(event,record,'disable')}>Disable and revoke</button>:
          <button type="button" className={button} ref={keep('restore:'+record.generation)} disabled={busy} onClick={event=>mutate(event,record,'restore')}>Restore installation (inactive)</button>}
        <button type="button" className={button} ref={keep('remove:'+record.generation)} disabled={busy} onClick={event=>mutate(event,record,'remove')}>Remove installation</button>
      </div>
    </div>)}
    {enableReview&&<div aria-label="Exact enable review" className="space-y-2 border border-border-subtle rounded-lg p-3">
      <p>Enable only this exact installation for the current visit, without approving any run.</p>
      <pre ref={enableReviewEl} dir="ltr" tabIndex={0} className="max-h-56 overflow-auto whitespace-break-spaces break-all text-xs">{installedText(enableReview)}</pre>
      <button type="button" ref={keep('enable')} disabled={busy} className={button} onClick={event=>{
        const node=enableReviewEl.current,root=host.current;
        const live=()=>visit()&&enableReviewRef.current===enableReview&&catalog.matches(enableReview)&&enableReviewEl.current===node&&exact(node,installedText(enableReview),root)&&enableReviewEl.current===node&&enableReviewRef.current===enableReview&&visit();
        if(!trusted(event,'enable')||!live())return;void work(async()=>{const active=await catalog.enable(enableReview,visit,live);if(!live()){catalog.unload(active);return;}unload();enabledRef.current=active;setEnabled(active);discardEnable();});
      }}>Enable reviewed installation for this visit</button> <button type="button" className={button} onClick={discardEnable}>Discard enable review</button>
    </div>}
    {enabled&&<div className="space-y-2">
      <p className="text-sm">Enabled for this visit: {enabled.record.plugin.name} · {enabled.record.plugin.version}. No run permission yet.</p>
      <button type="button" className={button} onClick={unload}>Unload installed recipe</button>
      <label className="block text-sm">Text for installed recipe<textarea ref={inputEl} className={inputClass} rows={3} maxLength={4096} disabled={busy} value={input}
        onChange={event=>{clearInvocation();setInput(event.target.value);setError('');}}/></label>
      <button type="button" className={button} ref={keep('preview')} disabled={busy||!!invocation} onClick={event=>{
        if(!trusted(event,'preview')||enabledRef.current!==enabled||inputEl.current?.value!==input)return;
        try{clearInvocation();const inv=catalog.prepare(enabled,input);invocationRef.current=inv;setInvocation(inv);}catch(e){showError(e);}
      }}>Preview installed recipe run</button>
    </div>}
    {invocation&&<div aria-label="Exact installed recipe run review" className="space-y-2 border border-border-subtle rounded-lg p-3">
      <p>Run these specific data-only operations once on the exact text?</p>
      <pre ref={invocationEl} dir="ltr" tabIndex={0} className="max-h-56 overflow-auto whitespace-break-spaces break-all text-xs">{invocationText(invocation)}</pre>
      <button type="button" ref={keep('run')} disabled={busy} className={button} onClick={event=>{
        const node=invocationEl.current,root=host.current,live=()=>runLive(invocation,node,root);if(!trusted(event,'run')||!live())return;
        const controller=new AbortController();runController.current=controller;
        void work(async()=>{try{const answer=await catalog.run(invocation,controller.signal,live);if(live()&&!controller.signal.aborted){invocationRef.current=undefined;setInvocation(undefined);setResult(answer);}}finally{if(runController.current===controller){runController.current=undefined;if(invocationRef.current===invocation)clearInvocation();}}});
      }}>Approve and run installed recipe once</button> <button type="button" className={button} onClick={clearInvocation}>Deny installed recipe run</button>
      <p className="text-xs">Or stage the exact recipe in a selected agent task. It will require another fresh one-use approval; the model only receives an opaque reference.</p>
      <button type="button" ref={keep('stage')} disabled={busy} className={button} onClick={event=>{
        const node=invocationEl.current,root=host.current,live=()=>runLive(invocation,node,root);if(!trusted(event,'stage')||!live())return;
        try{const transferred=catalog.transfer(invocation);handoffSelectedPlugin(transferred,new AbortController().signal,live);}catch(e){showError(e);}finally{if(mounted.current)clearInvocation();}
      }}>Add installed recipe task to composer</button>
    </div>}
    {result!==null&&<div aria-label="Installed recipe output"><strong>Actual local output</strong><pre className="whitespace-pre-wrap break-words">{result}</pre></div>}
    {error&&<p role="alert" className="text-sm text-red-400">{error}</p>}
  </section>;
}
