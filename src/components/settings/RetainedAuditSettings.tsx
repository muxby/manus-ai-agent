import React, {useEffect,useState} from 'react';
import { readDurableAudit, setDurableAudit, subscribeDurableAudit, type DurableAuditRow } from '../../agent-core/memory/durableAudit';

function describe(row:DurableAuditRow) {
  if(row.event==='tool_execution_end'&&row.result==='failed'&&row.reason==='permission_not_granted')return 'Tool did not run: permission not granted';
  if(row.event==='tool_execution_end'&&row.result==='failed'&&row.reason==='cancelled')return 'Tool cancelled before execution';
  if(row.event==='tool_execution_end')return row.result==='ok'?'Tool succeeded':row.result==='failed'?'Tool failed':'Tool finished';
  return row.event==='tool_execution_start'?'Tool started':row.event==='network:blocked'?'Network request blocked':'File access blocked';
}
export function RetainedAuditSettings(){
  const [view,setView]=useState(readDurableAudit),[failed,setFailed]=useState(false);
  useEffect(()=>{const refresh=()=>setView(readDurableAudit());const off=subscribeDurableAudit(refresh);refresh();return off;},[]);
  const label=view.enabled?'Disable and delete retained audit events':'Enable local audit retention';
  return <section aria-label="Retained audit events" className="rounded-lg border border-border-subtle bg-bg-secondary p-4 space-y-2">
    <h3 className="font-medium text-sm text-text-primary">Retain audit metadata locally</h3>
    <p className="text-xs text-text-secondary">Off by default. Keep up to 200 recorded tool starts, tool results and blocked network or file events in this profile for seven days. Only the timestamp, event ID, event type, actor category, outcome and one of two pre-execution reasons (permission not granted or cancelled) are saved here. No session IDs, tool names, URLs, paths, prompts, inputs or results. Independent recorded metadata events are saved separately. This is best-effort, not a complete ledger: concurrent views may lag, unavailable storage can omit events, and overlapping writes may temporarily retain more than 200 until the next cleanup. Retention is enforced on use or next app launch. Deletion is not secure erasure; if another tab crashes mid-write, the abandoned copy is cleaned up when the app next opens.</p>
    <button type="button" className="rounded-lg border border-border-subtle px-3 py-2 text-xs" disabled={!view.available}
      onClick={event=>{if(!event.nativeEvent.isTrusted||!event.currentTarget.isConnected||event.currentTarget.textContent!==label||readDurableAudit().enabled!==view.enabled)return;setFailed(!setDurableAudit(!view.enabled));setView(readDurableAudit());}}>
      {label}
    </button>
    <p role="status" className="text-xs text-text-tertiary">{failed||!view.available?'Local audit storage unavailable.':view.enabled?view.rows.length+' retained event(s).'+(view.partial?' At least one local audit record was unavailable or invalid.':''):'No audit events are being retained across app restarts.'}</p>
    {view.rows.length>0&&<details><summary className="cursor-pointer text-xs">View retained events</summary>
      <ol className="max-h-56 overflow-auto text-xs text-text-secondary">{view.rows.map(row=><li key={row.id}>
        <time dateTime={new Date(row.at).toISOString()}>{new Date(row.at).toLocaleString()}</time>{' · '+describe(row)+' · '+row.actor}</li>)}</ol></details>}
  </section>;
}
