import React, { useLayoutEffect, useRef, useState } from 'react';
import { Server, Plus, Trash2 } from 'lucide-react';
import { SettingsSection, useSettingsFilter } from './SharedUI';
import { ManualMCPCall } from './ManualMCPCall';
import {McpEndpointTransfer,type McpTransferOwner} from './McpEndpointTransfer';
import {useAgentStore} from '../../store/useAgentStore';
import type {ManualManifest} from '../../agent-core/mcp/ManualToolContract';
import type { CommitManualMcpDraft } from '../../lib/manualMcpComposerDraft';
import { discoverLocalMCP, localMCPEndpoint, type MCPDiscovery, type MCPSchemaPreview } from '../../agent-core/mcp';
import {
  LOCAL_MCP_STORAGE_KEY as storageKey, MAX_LOCAL_MCP_ENDPOINTS as maxSaved, loadLocalMcpInventory,
  saveLocalMcpInventory, validateLocalMcpMetadata, type SavedServer, type LocalMcpInventory,
} from '../../lib/localMcpInventory';
const filterItems = [{id:'mcp', text:'MCP Servers local endpoints Model Context Protocol tools configuration connect test discovery'}];
type Outcome = { endpoint: string; result?: MCPDiscovery; error?: string; cancelled?: true };
type DiscoveryAttempt = Readonly<{ endpoint: string; controller: AbortController }>;
const inputClass = 'rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-accent-purple/40';
const actionClass = 'inline-flex items-center justify-center rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-1.5 text-xs font-semibold text-text-secondary hover:text-text-primary disabled:opacity-40';

function SchemaPreview({ title, schema }: { title:string; schema?:MCPSchemaPreview }) {
  return <div>
    <p className="mb-1 font-semibold text-text-primary">{title}</p>
    {schema && 'json' in schema
      ? <pre dir="ltr" className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border-subtle bg-bg-tertiary p-2 font-mono">{schema.json}</pre>
      : <p>{!schema ? 'Not advertised by the server.'
        : 'unavailable' in schema && schema.unavailable === 'size' ? 'Schema is too large or deeply nested to preview.'
          : 'Schema is not supported for preview.'}</p>}
  </div>;
}

type InventoryView = { inventory: LocalMcpInventory; storageError: '' }
  | { inventory: null; storageError: string };

function canDiscover(address:string): boolean {
  try { return localMCPEndpoint(address)===address; } catch { return false; }
}

function readSaved(): InventoryView {
  try { return { inventory: loadLocalMcpInventory(localStorage), storageError: '' }; }
  catch (error) {
    return { inventory: null, storageError: error instanceof Error && !(error instanceof DOMException) ? error.message : 'Local MCP settings storage is unavailable.' };
  }
}

export const MCPServersSettings: React.FC<{ searchQuery: string; onComposerDraft?:CommitManualMcpDraft }> = ({ searchQuery,onComposerDraft }) => {
  const [inventoryView, setInventoryView] = useState(readSaved);
  const saved = inventoryView.inventory?.entries ?? [];
  const storageError = inventoryView.storageError;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [formError, setFormError] = useState('');
  const [transferNotice,setTransferNotice]=useState('');
  const [manual,setManual]=useState<{manifest:ManualManifest; signal:AbortSignal; inventory:LocalMcpInventory}>();
  const manualLease=useRef<AbortController|null>(null);
  const [running, setRunning] = useState<DiscoveryAttempt>();
  const [results, setResults] = useState<Map<string,Outcome>>(() => new Map());
  const pending = useRef<DiscoveryAttempt | null>(null);
  const [transfer,setTransfer]=useState<McpTransferOwner|null>(null),transferLease=useRef<McpTransferOwner|null>(null);
  const transferButton=useRef<HTMLButtonElement>(null);
  const visible = useSettingsFilter(filterItems, searchQuery).size > 0;
  useLayoutEffect(() => {
    if (!visible) {
      retireTransfer();
      pending.current?.controller.abort();
      pending.current = null;
      setRunning(undefined);
      setManual(undefined);
    }
    // A second view of the same profile can remove or replace the saved
    // endpoint. Never let previously approved UI state outlive that change.
    const invalidate = (event: StorageEvent) => {
      if(event.key !== storageKey && event.key !== null)return;
      retireTransfer();resetDiscoveryForStorageChange();
      setInventoryView(readSaved());
    };
    const off=useAgentStore.subscribe((next,previous)=>{
      if(next.view!==previous.view||next.currentSessionId!==previous.currentSessionId)retireTransfer();
    });
    const hidden=()=>{if(document.hidden)retireTransfer();};
    window.addEventListener('storage',invalidate);window.addEventListener('pagehide',retireTransfer);
    document.addEventListener('visibilitychange',hidden);
    return () => {
      off();window.removeEventListener('pagehide',retireTransfer);document.removeEventListener('visibilitychange',hidden);
      window.removeEventListener('storage',invalidate);
      const former=transferLease.current;transferLease.current=null;former?.controller.abort();
      pending.current?.controller.abort();pending.current=null;
      manualLease.current?.abort();manualLease.current=null;
    };
  }, [visible]);

  function retireTransfer() {
    const former=transferLease.current;transferLease.current=null;
    former?.controller.abort();setTransfer(null);
  }
  function ownsTransfer(owner:McpTransferOwner) {
    const state=useAgentStore.getState();
    return transferLease.current===owner&&!owner.controller.signal.aborted&&visible&&!document.hidden&&state.view==='settings'&&
      state.currentSessionId===owner.sessionId&&!pending.current&&!manualLease.current&&
      useAgentStore.getState()===state&&transferLease.current===owner&&!owner.controller.signal.aborted;
  }
  function openTransfer(event:React.MouseEvent<HTMLButtonElement>) {
    const state=useAgentStore.getState(),trigger=event.currentTarget;
    if(!event.nativeEvent.isTrusted||trigger!==transferButton.current||!trigger.isConnected||state.view!=='settings'||
      document.hidden||!visible||editing||pending.current||manualLease.current||transferLease.current||!inventoryView.inventory)return;
    const latest=readSaved();
    if(!latest.inventory||latest.inventory.raw!==inventoryView.inventory.raw){
      resetDiscoveryForStorageChange();setInventoryView(latest);setFormError('Saved MCP endpoints changed. Review the latest list before transferring.');return;
    }
    if(useAgentStore.getState()!==state||trigger!==transferButton.current||!trigger.isConnected||document.hidden||
      pending.current||manualLease.current||transferLease.current)return;
    const owner=Object.freeze({observed:latest.inventory,sessionId:state.currentSessionId,controller:new AbortController()});
    transferLease.current=owner;setTransfer(owner);setFormError('');setTransferNotice('');
  }
  function receivedTransfer(owner:McpTransferOwner,inventory:LocalMcpInventory,added:number){
    if(!ownsTransfer(owner))return;
    retireTransfer();resetDiscoveryForStorageChange();setInventoryView({inventory,storageError:''});
    setFormError('');
    // A new inspection is always needed; saved addresses are not checked.
    setTransferNotice('Added '+added+' new local MCP endpoint(s). No server was contacted.');
  }
  function resetDiscoveryForStorageChange() {
    pending.current?.controller.abort();pending.current=null;
    manualLease.current?.abort();manualLease.current=null;
    setManual(undefined);setRunning(undefined);setResults(new Map());
  }

  function selectManual(manifest?:ManualManifest) {
    // Revoke synchronously before changing the visible selection; an in-flight
    // recheck must never reach tools/call after this selection is replaced.
    manualLease.current?.abort();manualLease.current=null;
    if(!manifest){setManual(undefined);return;}
    if(transferLease.current)return;
    const observed=inventoryView.inventory;
    if(!observed||!discoveryInventoryCurrent(observed,manifest.endpoint,true)){setManual(undefined);return;}
    const lease=new AbortController();manualLease.current=lease;
    setManual({manifest,signal:lease.signal,inventory:observed});
  }
  function persist(next: readonly SavedServer[]) {
    const observed = inventoryView.inventory;
    if (!observed||transferLease.current) return false;
    setTransferNotice('');
    try {
      const inventory = saveLocalMcpInventory(localStorage, observed, next);
      resetDiscoveryForStorageChange();
      setInventoryView({inventory,storageError:''});
      return true;
    } catch (error) {
      const latest = readSaved();
      if (!latest.inventory || latest.inventory.raw !== observed.raw) resetDiscoveryForStorageChange();
      setInventoryView(latest);
      setFormError(error instanceof Error && !(error instanceof DOMException) ? error.message : 'Could not save MCP settings.');
      return false;
    }
  }
  function add(event: React.FormEvent) {
    event.preventDefault();
    try {
      const row = validateLocalMcpMetadata(name, endpoint);
      if (saved.length >= maxSaved) throw Error(`Save at most ${maxSaved} MCP endpoints.`);
      if (saved.some(item => item.endpoint === row.endpoint)) throw Error('This endpoint is already saved.');
      setFormError('');
      if (!persist([...saved,row])) return;
      setName('');setEndpoint('');setEditing(false);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Could not save the endpoint.');
    }
  }
  function remove(address: string) {
    setFormError('');
    persist(saved.filter(server => server.endpoint !== address));
  }
  function discoveryInventoryCurrent(observed:LocalMcpInventory,address:string,refresh=false): boolean {
    const latest=readSaved();
    if (latest.inventory?.raw===observed.raw && latest.inventory.entries.some(row=>row.endpoint===address)) return true;
    if (refresh) {
      resetDiscoveryForStorageChange();setInventoryView(latest);
      setFormError('Saved MCP endpoints changed. Review the latest list before discovering again.');
    }
    return false;
  }
  async function discover(address: string) {
    if (pending.current || transferLease.current || !canDiscover(address)) return;
    const observed=inventoryView.inventory;
    if (!observed || !discoveryInventoryCurrent(observed,address,true)) return;
    setFormError('');
    selectManual();
    const controller = new AbortController();
    const attempt = { endpoint: address, controller };
    pending.current = attempt;
    setRunning(attempt);
    setResults(old => {const next=new Map(old);next.delete(address);return next;});
    try {
      const result = await discoverLocalMCP(address, controller.signal,
        ()=>discoveryInventoryCurrent(observed,address));
      if (!controller.signal.aborted && pending.current===attempt && discoveryInventoryCurrent(observed,address,true)) {
        setResults(old => new Map(old).set(address,{endpoint:address,result}));
      }
    } catch (error) {
      if (!controller.signal.aborted && pending.current===attempt && discoveryInventoryCurrent(observed,address,true)) {
        setResults(old => new Map(old).set(address,{endpoint:address,error:
          error instanceof Error && error.name !== 'TimeoutError' && error.name !== 'TypeError'
            ? error.message : 'The local MCP discovery failed or timed out.'}));
      }
    } finally {
      if (pending.current === attempt) {
        pending.current = null;
        setRunning(undefined);
      }
    }
  }
  function cancel(attempt: DiscoveryAttempt) {
    if (pending.current !== attempt) return;
    // Only the exact action shown in this row can cancel its current lease.
    // Retire it before abort so a late completion cannot replace this status.
    pending.current = null;
    setRunning(current => current === attempt ? undefined : current);
    setResults(old => new Map(old).set(attempt.endpoint, {endpoint:attempt.endpoint,cancelled:true}));
    attempt.controller.abort();
  }

  return (
    <SettingsSection title="MCP Servers" isVisible={visible}>
      <div className="rounded-xl border border-border-subtle bg-bg-secondary p-4 text-sm text-text-secondary">
        Discover tools and inspect their schemas from a local Streamable HTTP MCP server you already started. Use literal 127.0.0.1 or [::1], a port from 1024–65535, and a clean path. Saving a server does not contact it.
        Discovery does not run tools or make them available to the agent. Qualifying contracts can be prepared for a separate, explicitly approved manual call. Remote servers, authentication and command-line servers are not supported here.
        <p className="mt-2 text-xs text-text-tertiary">Manual-call eligibility requires a complete, unambiguous tool list, supported bounded flat scalar inputs, and explicit server claims of read-only, nondestructive and closed-world behavior. Other unsupported metadata can also prevent preparation. These claims do not guarantee how a tool behaves.</p>
      </div>
      <div className="overflow-hidden rounded-xl border border-border-subtle bg-bg-tertiary">
        {saved.length === 0 && !storageError && <p className="px-4 py-6 text-sm text-text-tertiary">No MCP servers configured.</p>}
        <ul className="divide-y divide-border-subtle">
          {saved.map(server => {
            const outcome = results.get(server.endpoint);
            const report = outcome?.result;
            const supported = canDiscover(server.endpoint);
            return <li key={server.endpoint} className="space-y-2 px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-text-primary"><Server size={14} className="text-accent-teal" />{server.name}</h3>
                  <p className="mt-1 break-all font-mono text-xs text-text-tertiary">{server.endpoint}</p>
                </div>
                <div className="flex gap-2">
                  <button type="button" className={actionClass} disabled={!!running || !!transfer || !supported} onClick={() => void discover(server.endpoint)} aria-label={`Test and discover ${server.name}`}>
                    Test &amp; discover
                  </button>
                  {running?.endpoint === server.endpoint && <button type="button" className={actionClass} onClick={()=>cancel(running)}>Cancel discovery</button>}
                  <button type="button" className={actionClass} disabled={!!transfer || running?.endpoint === server.endpoint} onClick={() => remove(server.endpoint)} aria-label={`Remove ${server.name}`}><Trash2 size={14} /></button>
                </div>
              </div>
              <p role="status" className={`text-xs ${outcome?.error ? 'text-red-400' : report ? 'text-accent-teal' : 'text-text-tertiary'}`}>
                {!supported ? 'Saved legacy endpoint. Remove it and add an exact loopback IP, port and path before discovery.' : running?.endpoint === server.endpoint ? 'Checking local endpoint…' : outcome?.cancelled ? 'Discovery cancelled locally. No current report. Test again to check the endpoint.' : outcome?.error || (report
                  ? (report.advertisesTools ? `Discovery succeeded: ${report.tools.length} tool(s) shown.` : 'Discovery succeeded: server does not advertise tools.')
                  : 'Not checked in this view.')}
              </p>
              {report && <div className="space-y-1 rounded-lg border border-border-subtle bg-bg-primary p-3 text-xs text-text-secondary">
                <p className="break-all">Server: {report.serverName} · MCP {report.protocolVersion}</p>
                <ul className="space-y-2">
                  {report.tools.map((tool,index) => <li key={index} className="min-w-0 break-words rounded-md border border-border-subtle p-2">
                    <p><span className="font-mono">{tool.name}</span>{tool.description && ` — ${tool.description}`}</p>
                    <details className="mt-1">
                      <summary className="cursor-pointer font-semibold text-text-primary" aria-label={`Inspect schemas for ${tool.name}`}>Inspect schemas</summary>
                      <div className="mt-2 space-y-2">
                        <p>Reported by the server, not verified. Schema references are not loaded.</p>
                        <SchemaPreview title="Input schema" schema={tool.inputSchema} />
                        <SchemaPreview title="Output schema" schema={tool.outputSchema} />
                      </div>
                    </details>
                    {tool.manual ? <button type="button" disabled={!!running || !!transfer || manual?.manifest===tool.manual} className={actionClass+' mt-2'} onClick={()=>selectManual(tool.manual)}>
                      Prepare manual call
                    </button> : <p className="mt-2 text-text-tertiary"><span className="font-semibold text-text-secondary">Inspection only.</span> This reported contract is outside the supported manual-call subset. You can inspect its schemas, but cannot prepare or run it here.</p>}
                    {manual && manual.manifest===tool.manual && <ManualMCPCall key={tool.name} manifest={manual.manifest} selectionSignal={manual.signal} selectionCurrent={()=>manualLease.current?.signal===manual.signal&&!manual.signal.aborted&&discoveryInventoryCurrent(manual.inventory,manual.manifest.endpoint)} onComposerDraft={onComposerDraft} onClose={()=>selectManual()} />}
                  </li>)}
                </ul>
                {report.hasMoreTools && <p>Showing a limited preview from the first page.</p>}
                <p>{report.tools.some(tool=>tool.manual) ? 'Discovery did not run any tools. Manual calls never add tools to the agent.' : 'No tools were run or added to the agent.'}</p>
              </div>}
            </li>;
          })}
        </ul>
        <div className="border-t border-border-subtle p-3">
          {editing ? <form onSubmit={add} className="flex flex-col gap-2">
            <label htmlFor="local-mcp-name" className="text-xs font-semibold text-text-secondary">Server label</label>
            <input className={inputClass} id="local-mcp-name" value={name} maxLength={60} onChange={event => setName(event.target.value)} />
            <label htmlFor="local-mcp-endpoint" className="text-xs font-semibold text-text-secondary">Local MCP endpoint</label>
            <input className={inputClass} id="local-mcp-endpoint" value={endpoint} maxLength={512} onChange={event => setEndpoint(event.target.value)}
              placeholder="http://127.0.0.1:8765/mcp" autoComplete="off" spellCheck={false} />
            <div className="flex gap-2">
              <button type="submit" disabled={Boolean(storageError)} className={actionClass}>Save MCP endpoint</button>
              <button type="button" className={actionClass} onClick={() => {setEditing(false);setFormError('');}}>Cancel</button>
            </div>
          </form> : <button type="button" className={actionClass + ' gap-2'} onClick={() => setEditing(true)} disabled={Boolean(storageError) || !!transfer || saved.length >= maxSaved}>
            <Plus size={16} /> Add MCP endpoint
          </button>}
          <button ref={transferButton} type="button" className={actionClass+' ml-2'} disabled={!!storageError||editing||!!running||!!manual||!!transfer} onClick={openTransfer}>
            Transfer MCP endpoints
          </button>
          {transferNotice&&<p role="status" className="mt-2 text-xs text-text-secondary">{transferNotice}</p>}
          {(storageError || formError) && <p role="alert" className="mt-2 text-xs text-red-400">{storageError || formError}</p>}
          {storageError && <button type="button" className={actionClass+' mt-2'} onClick={()=>{
            resetDiscoveryForStorageChange();setInventoryView(readSaved());setFormError('');
          }}>Reload saved endpoints</button>}
        </div>
      </div>
      {transfer&&<McpEndpointTransfer owner={transfer} current={()=>ownsTransfer(transfer)}
        onClose={()=>{if(ownsTransfer(transfer))retireTransfer();}}
        onSaved={(inventory,added)=>receivedTransfer(transfer,inventory,added)}/>}
    </SettingsSection>
  );
};
