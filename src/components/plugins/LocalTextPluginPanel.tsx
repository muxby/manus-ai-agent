import {handoffSelectedPlugin} from '../../agent-core/agentSelectedMcp';
import {trustedIntegrationClick} from '../../lib/integrationConfirmation';
import {useEffect,useRef,useState} from 'react';
import {exampleTextPlugin,LocalTextPluginSession,type LocalTextInvocation,type LocalTextPlugin} from '../../agent-core/plugins/LocalTextPlugin';

const button='rounded-lg border border-border-subtle px-3 py-2 text-sm hover:bg-bg-tertiary disabled:opacity-40';
const inputClass='mt-1 w-full rounded-lg border border-border-subtle bg-bg-primary p-2 font-mono text-xs';
export function LocalTextPluginPanel({owns}:{owns:()=>boolean}){
  const host=useRef<HTMLElement>(null),enableButton=useRef<HTMLButtonElement>(null),runButton=useRef<HTMLButtonElement>(null),agentButton=useRef<HTMLButtonElement>(null);
  const stepsEl=useRef<HTMLParagraphElement>(null),nameEl=useRef<HTMLParagraphElement>(null),preview=useRef<HTMLPreElement>(null);
  const exact=(p:LocalTextPlugin)=>host.current?.contains(stepsEl.current)&&host.current?.contains(nameEl.current)&&
    stepsEl.current?.textContent==='Steps: '+p.steps.join(' → ')&&nameEl.current?.textContent===p.name+' · '+p.version;
  const [session]=useState(()=>new LocalTextPluginSession(owns));
  const [source,setSource]=useState(''),[input,setInput]=useState(''),[result,setResult]=useState<string|null>(null);
  const [draft,setDraft]=useState<LocalTextPlugin>(),[enabled,setEnabled]=useState<LocalTextPlugin>();
  const [invocation,setInvocation]=useState<LocalTextInvocation>(),[error,setError]=useState('');
  const sourceEl=useRef<HTMLTextAreaElement>(null),inputEl=useRef<HTMLTextAreaElement>(null);
  useEffect(()=>()=>session.clear(),[session]);
  const reset=()=>{session.clear();setDraft(undefined);setEnabled(undefined);setInput('');setInvocation(undefined);setResult(null);setError('');};
  const guarded=(fn:()=>void)=>{if(!owns())return;setError('');try{fn();}catch(e){setError(e instanceof Error?e.message:'The recipe was not run.');}};
  return <section ref={host} aria-label="Local text plugins" className="space-y-3 rounded-xl border border-border-subtle bg-bg-secondary p-5">
    <h2 className="text-xl font-bold">Local text plugins</h2>
    <p className="text-sm text-text-secondary">Review a JSON recipe before enabling it for this visit. It can transform only the text you approve. No scripts, network, files, model, or saved permission.</p>
    <label className="block text-sm">Recipe JSON<textarea ref={sourceEl} className={inputClass} rows={4} maxLength={2048} value={source}
      onChange={e=>{reset();setSource(e.target.value);}}/></label>
    <div className="flex flex-wrap gap-2"><button type="button" className={button} onClick={()=>{reset();setSource(exampleTextPlugin);}}>Use example recipe</button>
      <button type="button" className={button} disabled={!source||!!draft||!!enabled} onClick={()=>guarded(()=>{if(sourceEl.current?.value!==source)return;setDraft(session.review(source));})}>Review recipe</button></div>
    {(draft||enabled)&&<div className="space-y-2 rounded-lg border border-border-subtle p-3" aria-label="Recipe review">
      <p ref={nameEl} className="font-semibold">{(draft??enabled)!.name} · {(draft??enabled)!.version}</p>
      <p ref={stepsEl} className="font-mono text-xs">Steps: {(draft??enabled)!.steps.join(' → ')}</p>
      <p className="text-xs">Access: one manually supplied text input. Direct-run results stay in this panel; a separately sent selected task uses its session transcript.</p>
      <div className="flex gap-2">{draft&&<button type="button" className={button} ref={enableButton} onClick={e=>guarded(()=>{if(!trustedIntegrationClick(e,enableButton.current,host.current,owns)||!exact(draft)||sourceEl.current?.value!==source)return;session.enable(draft);setEnabled(draft);setDraft(undefined);})}>Enable reviewed recipe</button>}
      <button type="button" className={button} onClick={reset}>{enabled?'Unload recipe':'Discard recipe review'}</button></div>
    </div>}
    {enabled&&<><label className="block text-sm">Text for this plugin<textarea ref={inputEl} className={inputClass} rows={3} maxLength={4096} value={input}
      onChange={e=>{session.cancelRun();setInvocation(undefined);setResult(null);setError('');setInput(e.target.value);}}/></label>
      <button type="button" className={button} disabled={!!invocation} onClick={()=>guarded(()=>{setResult(null);if(inputEl.current?.value!==input)return;setInvocation(session.prepare(enabled,input));})}>Preview one run</button></>}
    {invocation&&<div aria-label="One-time plugin permission" className="space-y-2 border-l-2 border-accent-purple pl-3">
      <p>Run <strong>{invocation.plugin.name}</strong> once on exactly this text?</p><pre ref={preview} className="whitespace-pre-wrap break-words text-xs">{JSON.stringify(invocation.input)}</pre>
      <div className="flex gap-2"><button type="button" className={button} ref={runButton} onClick={e=>guarded(()=>{if(!trustedIntegrationClick(e,runButton.current,host.current,owns)||!exact(invocation.plugin)||!host.current?.contains(preview.current)||preview.current?.textContent!==JSON.stringify(invocation.input)||inputEl.current?.value!==invocation.input)return;const value=session.run(invocation);setInvocation(undefined);setResult(value);})}>Approve and run once</button>
      <button type="button" className={button} onClick={()=>{session.cancelRun();setInvocation(undefined);}}>Deny run</button></div>
      <p className="text-xs">Or stage an agent task. It will request one fresh approval and display the actual recipe output. Neither input nor output is sent to a model. The approved selected-task output may appear in the existing session transcript.</p>
      <button type="button" ref={agentButton} className={button} onClick={e=>guarded(()=>{
        const live=()=>owns()&&exact(invocation.plugin)&&!!host.current?.contains(preview.current)&&preview.current?.textContent===JSON.stringify(invocation.input)&&inputEl.current?.value===invocation.input;
        if(!trustedIntegrationClick(e,agentButton.current,host.current,owns)||!live())return;
        const selected=session.transfer(invocation);
        try{handoffSelectedPlugin(selected,new AbortController().signal,live);}finally{setInvocation(undefined);}
      })}>Add selected recipe task to composer</button></div>}
    {result!==null&&<div aria-label="Plugin output"><strong>Local output</strong><pre className="whitespace-pre-wrap break-words">{result}</pre></div>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
