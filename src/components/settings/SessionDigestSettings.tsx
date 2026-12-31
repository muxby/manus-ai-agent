import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { useTranscriptStore } from '../../store/useTranscriptStore';
import { useAgentStore } from '../../store/useAgentStore';
import { uniqueDraftOwner } from '../../lib/composerDrafts';
import { digestEnabled, digestSettingsLabel, enableSessionDigest, forgetSessionDigest, reviewSessionDigest, subscribeDigestSettings } from '../../agent-core/memory/sessionDigest';

export function SessionDigestSettings() {
  const id=useAgentStore(s=>uniqueDraftOwner(s.currentSessionId,s.sessions)) ?? null;
  const title=useAgentStore(s=>s.sessions.find(row=>row.id===id)?.title);
  const status=useSyncExternalStore(subscribeDigestSettings,()=>digestSettingsLabel(id),()=>'off');
  const [error,setError]=useState('');
  const [inspection,setInspection]=useState<ReturnType<typeof reviewSessionDigest>>();
  const transcript=useTranscriptStore(s=>id?s.messagesBySession[id]:undefined);
  useEffect(()=>{setInspection(undefined);setError('');},[id]);
  const visible=inspection?.session===id&&transcript&&inspection.current(transcript)?inspection:undefined;
  const enabled=status.startsWith('on');
  const intentional=(event:React.MouseEvent<HTMLButtonElement>,label:string)=>event.nativeEvent.isTrusted&&
    event.currentTarget.isConnected&&event.currentTarget.textContent===label;
  const toggleLabel=enabled?'Turn off and delete session digest':'Enable this session’s local digest';
  const revealLabel=visible?'Hide retained excerpts':'Review retained excerpts';
  function currentOwner(){
    const live=useAgentStore.getState();
    return !!id && live.view==='settings' && id===uniqueDraftOwner(live.currentSessionId,live.sessions);
  }
  function reveal(event:React.MouseEvent<HTMLButtonElement>){
    if(!intentional(event,revealLabel))return;
    if(!id||!currentOwner())return;
    if(visible){setInspection(undefined);return;}
    const result=reviewSessionDigest(id,useTranscriptStore.getState().messagesBySession[id]??[]);
    setInspection(result);setError(result?'':'No current, verifiable retained excerpts to show.');
  }
  function suppress(event:React.MouseEvent<HTMLButtonElement>,index:number){
    if(!intentional(event,'Suppress this older turn'))return;
    if(!visible||!id||!currentOwner())return;
    const live=useTranscriptStore.getState().messagesBySession[id]??[];
    let ok=false;try{ok=visible.suppress(index,live);}catch{/* A storage failure is not a successful deletion. */}
    setInspection(undefined);
    setError(ok?'Older-turn recall suppressed for this source.':'Unable to verify this source or save the exclusion. Review it again, or disable recall.');
  }
  function toggle(event:React.MouseEvent<HTMLButtonElement>){
    if(!intentional(event,toggleLabel))return;
    const live=useAgentStore.getState();
    if(!id || live.view!=='settings' || id!==uniqueDraftOwner(live.currentSessionId,live.sessions) || digestEnabled(id)!==enabled)return;
    const ok=enabled?forgetSessionDigest(id):enableSessionDigest(id);
    setInspection(undefined);setError(ok?'':'Local storage is unavailable or the 16-session limit was reached.');
  }
  return <div role="group" aria-label="Session recall" className="rounded-lg border border-border-subtle p-3 space-y-2">
    <h3 className="font-semibold text-sm text-text-primary">Recall older turns in this session</h3>
    <p className="text-xs text-text-secondary">{id?'Selected session: '+(title || 'Untitled session'):'Select a session first.'}</p>
    <p className="text-xs text-text-tertiary">Off by default. When enabled, ordinary follow-up tasks can send relevant excerpts from this session’s older chat back to the same Ollama model and loopback endpoint. The endpoint may forward requests. Excerpts may influence proposed actions; they do not grant tool or workspace access. Tool, private-note and private-file results are excluded. “Exclude earlier chat” blocks recall for that request, not use of its new ordinary turn in later tasks.</p>
    <p className="text-xs text-text-tertiary">Up to 16 pairs of question and answer excerpts are stored unencrypted in this browser profile. Search builds latent vectors from those excerpts on this device, without calling an embedding service. It can miss paraphrases. A turn must still exist in the session transcript. Excerpts expire seven days after their source question; cleanup runs when the app next opens or uses recall. Turning recall off deletes the digest, not your chat. Already-sent model requests cannot be recalled. Deletion is not secure erasure; if another tab crashes mid-write, the abandoned copy is cleaned up when the app next opens.</p>
    <p className="text-xs text-text-secondary" role="status">{'Session recall: '+status+(error?' · '+error:'')}</p>
    <button type="button" disabled={!id} onClick={toggle} className="rounded-lg border border-border-subtle px-3 py-2 text-xs disabled:opacity-40">
      {toggleLabel}
    </button>
    {enabled&&<button type="button" onClick={reveal} aria-expanded={!!visible} className="ml-2 rounded-lg border border-border-subtle px-3 py-2 text-xs">
      {revealLabel}
    </button>}
    {visible&&<section aria-label="Retained session excerpts" className="space-y-2 p-2 text-xs">
      <p>Revision {visible.revision}. Source: ordinary chat delivered to {visible.recipient}. Suppress a turn to exclude it from older-turn recall through its expiry. This clears the digest cache; other eligible turns can be rebuilt on the next request. This does not delete the conversation or change ordinary recent history.</p>
      <ol className="space-y-3">{visible.rows.map((row,i)=><li key={i} className="rounded border border-border-subtle p-2 break-words">
        <time dateTime={new Date(row.asked).toISOString()}>{new Date(row.asked).toLocaleString()}</time>
        <p>Question: {row.question}</p><p>Answer: {row.answer}</p>
        <button type="button" className="mt-2 rounded border border-border-subtle px-2 py-1" onClick={event=>suppress(event,i)}>Suppress this older turn</button>
      </li>)}</ol>
    </section>}
  </div>;
}
