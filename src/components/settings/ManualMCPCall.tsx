import React,{useLayoutEffect,useRef,useState} from 'react';
import {executeManualMCP,type MCPManualResult} from '../../agent-core/mcp';
import {prepareManualProposal,type ManualManifest,type ManualProposal} from '../../agent-core/mcp/ManualToolContract';

const action='rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-2 text-xs font-semibold text-text-secondary hover:text-text-primary disabled:opacity-40';

export function ManualMCPCall({manifest,selectionSignal,onClose}:{manifest:ManualManifest;selectionSignal:AbortSignal;onClose:()=>void}) {
  const [args,setArgs]=useState('{}');
  const [proposal,setProposal]=useState<ManualProposal>();
  const [trusted,setTrusted]=useState(false);
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<MCPManualResult>();
  const [status,setStatus]=useState('');
  const active=useRef<AbortController|null>(null);
  useLayoutEffect(()=>()=>{active.current?.abort();active.current=null;},[]);
  function prepare() {
    setProposal(undefined);setTrusted(false);setResult(undefined);setStatus('');
    try {
      // Reject over-budget drafts before JSON.parse; the contract additionally
      // bounds the exact validated serialized parameters and display preview.
      if(new TextEncoder().encode(args).length>4096)throw Error('Argument JSON is limited to 4 KiB.');
      let value:unknown;
      try {value=JSON.parse(args);} catch{throw Error('Enter one valid JSON object.');}
      setProposal(prepareManualProposal(manifest,value));
    } catch(error){setStatus(error instanceof Error?error.message:'Could not validate this proposal.');}
  }
  async function run() {
    if(!proposal || !trusted || active.current || selectionSignal.aborted)return;
    const exact=proposal, controller=new AbortController();
    active.current=controller;setBusy(true);setProposal(undefined);setTrusted(false);setStatus('Rechecking the exact local MCP contract…');
    try{
      const response=await executeManualMCP(exact,AbortSignal.any([controller.signal,selectionSignal]));
      if(active.current===controller && !controller.signal.aborted && !selectionSignal.aborted){
        setResult(response);setStatus(response.isError?'Server reported a tool error.':'Server returned a tool result.');
      }
    }catch(error){
      if(active.current===controller && !controller.signal.aborted && !selectionSignal.aborted)setStatus(error instanceof Error?error.message:'No confirmed tool result.');
    }finally{
      if(active.current===controller){active.current=null;setBusy(false);}
    }
  }
  function cancel(){
    active.current?.abort();active.current=null;setBusy(false);
    setStatus('Cancelled locally. If sent, the server may already have run the call. No retry was sent.');
  }
  return <div role="group" aria-label="Manual local MCP tool" className="mt-2 space-y-2 rounded-md border border-border-subtle p-3 text-xs text-text-secondary">
    <h4 className="font-semibold text-text-primary">Manual tool call</h4>
    <p className="break-all">Endpoint: <span className="font-mono">{manifest.endpoint}</span></p>
    <p className="break-all">Server: {manifest.serverName} · {manifest.serverVersion} · MCP {manifest.protocolVersion}</p>
    <p className="break-all">Tool: <span className="font-mono">{manifest.toolName}</span></p>
    <p>Server read-only and nondestructive annotations are claims, not guarantees. Only use a local server you trust. Calls may have effects and cannot be undone by Manus.</p>
    <p>Arguments must match the supported schema. No argument or result is saved by Manus or handed to the agent or any model by this panel.</p>
    <ul className="space-y-1">{manifest.fields.map(field=><li key={field.key} className="break-all">
      <span className="font-mono">{field.key}</span> · {field.type} · {field.required?'required':'optional'}
      {field.enum && ' · choices: '+JSON.stringify(field.enum).replace(/[\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/gu,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))}
    </li>)}</ul>
    <label className="block space-y-1">Tool arguments (JSON)
      <textarea rows={4} className="w-full rounded-lg border border-border-subtle bg-bg-tertiary p-2 font-mono" value={args}
        disabled={busy} onChange={event=>{setArgs(event.target.value);setProposal(undefined);setTrusted(false);setResult(undefined);setStatus('');}} />
    </label>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={action} disabled={busy} onClick={prepare}>Validate and preview call</button>
      {busy && <button type="button" className={action} onClick={cancel}>Cancel manual call</button>}
      <button type="button" className={action} disabled={busy} onClick={onClose}>Close manual call</button>
    </div>
    {proposal && <div className="space-y-2 rounded-lg border border-accent-purple/40 p-3">
      <p className="font-semibold">Exact call to {proposal.manifest.endpoint}</p>
      <pre aria-label="Exact MCP call parameters" dir="ltr" className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-bg-tertiary p-2 font-mono">{proposal.jsonPreview}</pre>
      <label className="flex items-start gap-2"><input type="checkbox" checked={trusted} onChange={event=>setTrusted(event.target.checked)} />
        I trust this local server and approve these exact arguments for one call.</label>
      <button type="button" className={action} disabled={!trusted} onClick={()=>void run()}>Run approved call once</button>
    </div>}
    {status && <p role="status">{status}</p>}
    {result && <div>
      <p className="font-semibold">Actual server result (untrusted text)</p>
      <pre aria-label="Actual MCP tool result" dir="ltr" className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-bg-tertiary p-2 font-mono">{result.resultJson}</pre>
    </div>}
  </div>;
}
