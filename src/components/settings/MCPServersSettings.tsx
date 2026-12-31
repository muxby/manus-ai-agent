import React, { useLayoutEffect, useRef, useState } from 'react';
import { Server, Plus, Trash2 } from 'lucide-react';
import { SettingsSection, useSettingsFilter } from './SharedUI';
import { ManualMCPCall } from './ManualMCPCall';
import {McpEndpointTransfer,type McpTransferOwner} from './McpEndpointTransfer';
import {useAgentStore} from '../../store/useAgentStore';
import {uniqueDraftOwner} from '../../lib/composerDrafts';
import type {ManualManifest} from '../../agent-core/mcp/ManualToolContract';
import type { CommitManualMcpDraft } from '../../lib/manualMcpComposerDraft';
import { discoverLocalMCP, localMCPEndpoint, type MCPDiscovery, type MCPSchemaPreview } from '../../agent-core/mcp';
import {
  LOCAL_MCP_STORAGE_KEY as storageKey, MAX_LOCAL_MCP_ENDPOINTS as maxSaved, loadLocalMcpInventory,
  saveLocalMcpInventory, validateLocalMcpMetadata, type SavedServer, type LocalMcpInventory,
} from '../../lib/localMcpInventory';
const filterItems = [{id:'mcp', text:'MCP Servers local endpoints Model Context Protocol tools configuration connect test discovery'}];
type DiscoveryBinding = Readonly<{ generation:number; owner:object; sessionId:string|null; observed:LocalMcpInventory;
  server:SavedServer; host:HTMLDivElement; row:HTMLElement; button:HTMLButtonElement }>;
type DiscoveryAttempt = Readonly<{ endpoint:string; binding:DiscoveryBinding; controller:AbortController }>;
type DiscoveryReport = Readonly<{ binding:DiscoveryBinding; result:MCPDiscovery }>;
type Outcome = { endpoint:string; report?:DiscoveryReport; error?:string; cancelled?:true };
type DiscoveryActivation = Readonly<{event:MouseEvent;
  kind:'discover'; binding:DiscoveryBinding}> | Readonly<{event:MouseEvent; kind:'manual';
  report:DiscoveryReport; index:number; button:HTMLButtonElement; row:HTMLElement}>;
const newDiscoveryOwner=Object.freeze({});
type AgentState=ReturnType<typeof useAgentStore.getState>;
function discoveryOwnerRecord(state:AgentState):object|undefined{
  try{
    const selected=uniqueDraftOwner(state.currentSessionId,state.sessions);
    if(state.view!=='settings'||selected===undefined||selected!==state.currentSessionId)return;
    if(selected===null)return newDiscoveryOwner;
    const matches=state.sessions.filter(session=>session?.id===state.currentSessionId);
    return matches.length===1?matches[0]:undefined;
  }catch{return;}
}
function visibleDiscoveryAction(button:HTMLButtonElement):boolean{
  try{
    if(!button.isConnected||button.disabled||document.hidden||document.visibilityState!=='visible'||
      !document.hasFocus()||document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]'))return false;
    const v=window.visualViewport,layoutWidth=innerWidth,layoutHeight=innerHeight;
    if(![layoutWidth,layoutHeight].every(Number.isFinite)||layoutWidth<=0||layoutHeight<=0||
      (v&&(v.scale!==1||v.offsetLeft!==0||v.offsetTop!==0||![v.width,v.height].every(Number.isFinite)||v.width<=0||v.height<=0)))return false;
    const width=Math.min(layoutWidth,v?.width??layoutWidth),height=Math.min(layoutHeight,v?.height??layoutHeight);
    const r=button.getBoundingClientRect();
    let l=0,t=0,rr=width,bb=height;
    if(![r.left,r.top,r.right,r.bottom,rr,bb].every(Number.isFinite)||r.width<=0||r.height<=0)return false;
    for(let node:HTMLElement|null=button,depth=0;node;node=node.parentElement){
      if(++depth>128||node.hidden||node.inert||node.getAttribute('aria-hidden')==='true')return false;
      const css=getComputedStyle(node);
      if(css.display==='none'||css.visibility!=='visible'||Number(css.opacity)!==1||
        [css.filter,css.clipPath,css.getPropertyValue('mask-image'),css.getPropertyValue('-webkit-mask-image')].some(value=>value&&value!=='none'))return false;
      if(node===button)continue;
      const bounds=node.getBoundingClientRect(),x=bounds.left+node.clientLeft,y=bounds.top+node.clientTop;
      if(![x,y,node.clientWidth,node.clientHeight].every(Number.isFinite))return false;
      if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowX)){l=Math.max(l,x);rr=Math.min(rr,x+node.clientWidth);}
      if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowY)){t=Math.max(t,y);bb=Math.min(bb,y+node.clientHeight);}
    }
    if(r.left<l||r.top<t||r.right>rr||r.bottom>bb)return false;
    const dx=Math.min(6,r.width/4),dy=Math.min(6,r.height/4);
    const hit=[[r.left+dx,r.top+dy],[r.right-dx,r.top+dy],[r.left+dx,r.bottom-dy],[r.right-dx,r.bottom-dy],
      [(r.left+r.right)/2,(r.top+r.bottom)/2]].every(([x,y])=>{const el=document.elementFromPoint(x,y);return !!el&&button.contains(el);});
    const after=button.getBoundingClientRect(),vv=window.visualViewport;
    return hit&&v===vv&&innerWidth===layoutWidth&&innerHeight===layoutHeight&&
      (!vv||(vv.scale===1&&vv.offsetLeft===0&&vv.offsetTop===0&&
      Math.min(layoutWidth,vv.width)===width&&Math.min(layoutHeight,vv.height)===height))&&
      after.left===r.left&&after.top===r.top&&after.right===r.right&&after.bottom===r.bottom&&
      button.isConnected&&!button.disabled&&!document.hidden&&document.visibilityState==='visible'&&document.hasFocus()&&
      !document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]');
  }catch{return false;}
}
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
  const [manualRetired,setManualRetired]=useState(false);
  const pendingManualRetirement=useRef(false);
  const [manual,setManual]=useState<{manifest:ManualManifest; signal:AbortSignal; report:DiscoveryReport}>();
  const manualLease=useRef<AbortController|null>(null);
  const [running, setRunning] = useState<DiscoveryAttempt>();
  const [results, setResults] = useState<Map<string,Outcome>>(() => new Map());
  const pending = useRef<DiscoveryAttempt | null>(null);
  const discoveryHost=useRef<HTMLDivElement>(null),discoveryGeneration=useRef(0),discoveryMounted=useRef(false),discoveryPageHidden=useRef(false);
  const discoveryActivation=useRef<DiscoveryActivation|null>(null),discoveryReports=useRef(new Map<string,DiscoveryReport>());
  const [transfer,setTransfer]=useState<McpTransferOwner|null>(null),transferLease=useRef<McpTransferOwner|null>(null);
  const transferButton=useRef<HTMLButtonElement>(null);
  const visible = useSettingsFilter(filterItems, searchQuery).size > 0;
  useLayoutEffect(() => {
    discoveryMounted.current=true;
    if(pendingManualRetirement.current){pendingManualRetirement.current=false;setManualRetired(true);}
    if (!visible) {
      retireTransfer();
      resetDiscoveryForStorageChange();
    }
    // A second view of the same profile can remove or replace the saved
    // endpoint. Never let previously approved UI state outlive that change.
    const invalidate = (event: StorageEvent) => {
      if(event.key !== storageKey && event.key !== null)return;
      retireTransfer();resetDiscoveryForStorageChange();
      setInventoryView(readSaved());
    };
    const off=useAgentStore.subscribe((next,previous)=>{
      const changed=next.view!==previous.view||next.currentSessionId!==previous.currentSessionId;
      if(changed)retireTransfer();
      // Retire on the delivered transition, not merely the restored state.
      if(changed||discoveryOwnerRecord(next)!==discoveryOwnerRecord(previous))resetDiscoveryForStorageChange();
    });
    const hidden=()=>{if(document.hidden)retireTransfer();resetDiscoveryForStorageChange();};
    const pageHide=()=>{discoveryPageHidden.current=true;retireTransfer();resetDiscoveryForStorageChange();};
    const pageShow=()=>{discoveryPageHidden.current=false;resetDiscoveryForStorageChange();};
    window.addEventListener('storage',invalidate);window.addEventListener('pagehide',pageHide);window.addEventListener('pageshow',pageShow);
    document.addEventListener('visibilitychange',hidden);
    return () => {
      discoveryMounted.current=false;off();window.removeEventListener('pagehide',pageHide);window.removeEventListener('pageshow',pageShow);
      document.removeEventListener('visibilitychange',hidden);window.removeEventListener('storage',invalidate);
      const former=transferLease.current;transferLease.current=null;former?.controller.abort();
      resetDiscoveryForStorageChange(false);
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
  function closeManual(update=true) {
    // Revoke synchronously before changing the visible selection; an in-flight
    // recheck must never reach tools/call after this selection is replaced.
    const former=manualLease.current;manualLease.current=null;former?.abort();
    if(update)setManual(undefined);
  }
  function resetDiscoveryForStorageChange(update=true) {
    ++discoveryGeneration.current;discoveryActivation.current=null;discoveryReports.current.clear();
    const former=pending.current;pending.current=null;former?.controller.abort();
    if(manualLease.current!==null)pendingManualRetirement.current=true;
    closeManual(update);
    // The revoked panel may have contained an in-flight call. Do not keep
    // its private result or claim it ran; preserve only generic uncertainty.
    // A visibility effect cleanup may run before the new hidden section
    // commits. Retain only this bit until the same mounted instance updates.
    if(update){
      setRunning(undefined);setResults(new Map());
      if(pendingManualRetirement.current){pendingManualRetirement.current=false;setManualRetired(true);}
    }
  }

  function ownerCurrent(binding:DiscoveryBinding) {
    try{
      const state=useAgentStore.getState();
      return discoveryMounted.current&&visible&&!discoveryPageHidden.current&&!document.hidden&&document.visibilityState==='visible'&&
        discoveryGeneration.current===binding.generation&&state.currentSessionId===binding.sessionId&&
        discoveryOwnerRecord(state)===binding.owner&&useAgentStore.getState()===state&&
        discoveryGeneration.current===binding.generation&&discoveryHost.current===binding.host&&binding.host.isConnected&&
        binding.row.isConnected&&binding.host.contains(binding.row)&&binding.button.isConnected&&binding.row.contains(binding.button);
    }catch{return false;}
  }
  function exactDiscoveryControl(binding:DiscoveryBinding) {
    const {host,row,server,button}=binding;
    try{
      const matching=Array.from(host.querySelectorAll('[data-local-mcp-row]')).filter(el=>el.getAttribute('data-local-mcp-row')===server.endpoint);
      const buttons=row.querySelectorAll('[data-local-mcp-discover]'),titles=row.querySelectorAll('[data-local-mcp-name]'),addresses=row.querySelectorAll('[data-local-mcp-address]');
      return matching.length===1&&matching[0]===row&&buttons.length===1&&buttons[0]===button&&titles.length===1&&titles[0].textContent===server.name&&
        addresses.length===1&&addresses[0].textContent===server.endpoint&&
        button.type==='button'&&button.getAttribute('aria-label')==='Test and discover '+server.name&&button.textContent?.trim()==='Test & discover'&&
        binding.observed.entries.filter(item=>item.endpoint===server.endpoint&&item.name===server.name).length===1&&ownerCurrent(binding);
    }catch{return false;}
  }
  function inventoryCurrent(binding:DiscoveryBinding,stillOwned:()=>boolean) {
    if(!stillOwned()||!ownerCurrent(binding))return false;
    const latest=readSaved();
    // Raw storage reads can themselves retire the owner. Never refresh or
    // revive a different/newer lease after a reentrant transition.
    if(!stillOwned()||!ownerCurrent(binding))return false;
    if(latest.inventory?.raw===binding.observed.raw&&latest.inventory.entries.some(row=>row.endpoint===binding.server.endpoint&&row.name===binding.server.name))
      return stillOwned()&&ownerCurrent(binding);
    resetDiscoveryForStorageChange();setInventoryView(latest);
    setFormError('Saved MCP endpoints changed. Review the latest list before discovering again.');
    return false;
  }
  function reportIdentity(report:DiscoveryReport) {
    return discoveryReports.current.get(report.binding.server.endpoint)===report&&ownerCurrent(report.binding)&&exactDiscoveryControl(report.binding);
  }
  function currentReport(report:DiscoveryReport) {
    const owns=()=>reportIdentity(report);
    return owns()&&inventoryCurrent(report.binding,owns)&&owns();
  }
  function manualControl(report:DiscoveryReport,index:number,button:HTMLButtonElement,row:HTMLElement) {
    try{
      const tool=report.result.tools[index],names=row.querySelectorAll('[data-local-mcp-tool-name]');
      const matches=Array.from(report.binding.row.querySelectorAll('[data-local-mcp-tool]')).filter(el=>el.getAttribute('data-local-mcp-tool')===String(index));
      return !!tool?.manual&&reportIdentity(report)&&row.isConnected&&report.binding.row.contains(row)&&
        row.closest('[data-local-mcp-row]')===report.binding.row&&matches.length===1&&matches[0]===row&&
        names.length===1&&names[0].textContent===tool.name&&
        row.querySelectorAll('[data-local-mcp-prepare]').length===1&&row.querySelector('[data-local-mcp-prepare]')===button&&
        button.type==='button'&&button.textContent==='Prepare manual call'&&button.isConnected&&visibleDiscoveryAction(button)&&reportIdentity(report);
    }catch{return false;}
  }
  function captureManual(event:React.MouseEvent<HTMLButtonElement>,report:DiscoveryReport,index:number) {
    discoveryActivation.current=null;
    const button=event.currentTarget,row=button.closest<HTMLElement>('[data-local-mcp-tool]');
    if(!event.nativeEvent.isTrusted||!row||pending.current||transferLease.current||
      !(event.target instanceof Node)||!button.contains(event.target)||!manualControl(report,index,button,row))return;
    if(currentReport(report)&&manualControl(report,index,button,row))
      discoveryActivation.current={event:event.nativeEvent,kind:'manual',report,index,button,row};
  }
  function prepareManual(event:React.MouseEvent<HTMLButtonElement>,report:DiscoveryReport,index:number) {
    const accepted=discoveryActivation.current;discoveryActivation.current=null;
    if(!accepted||accepted.kind!=='manual'||accepted.event!==event.nativeEvent||!event.nativeEvent.isTrusted||
      accepted.report!==report||accepted.index!==index||accepted.button!==event.currentTarget||pending.current||transferLease.current||
      !manualControl(report,index,accepted.button,accepted.row)||!currentReport(report)||!manualControl(report,index,accepted.button,accepted.row))return;
    const manifest=report.result.tools[index]?.manual;
    if(!manifest)return;
    closeManual();
    if(!currentReport(report)||!manualControl(report,index,accepted.button,accepted.row))return;
    const lease=new AbortController();manualLease.current=lease;
    setManual({manifest,signal:lease.signal,report});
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
  function captureDiscovery(event:React.MouseEvent<HTMLButtonElement>,server:SavedServer) {
    discoveryActivation.current=null;
    const button=event.currentTarget,row=button.closest<HTMLElement>('[data-local-mcp-row]'),host=discoveryHost.current;
    const generation=discoveryGeneration.current,observed=inventoryView.inventory,state=useAgentStore.getState(),owner=discoveryOwnerRecord(state);
    if(!event.nativeEvent.isTrusted||!row||!host||!observed||!owner||pending.current||transferLease.current||!canDiscover(server.endpoint)||
      !(event.target instanceof Node)||!button.contains(event.target)||!observed.entries.includes(server)||useAgentStore.getState()!==state||
      discoveryGeneration.current!==generation)return;
    const binding=Object.freeze({generation,owner,sessionId:state.currentSessionId,observed,server,host,row,button});
    const owns=()=>exactDiscoveryControl(binding)&&visibleDiscoveryAction(button)&&ownerCurrent(binding)&&!pending.current&&!transferLease.current;
    if(owns()&&inventoryCurrent(binding,owns)&&owns())discoveryActivation.current={event:event.nativeEvent,kind:'discover',binding};
  }
  async function discover(event:React.MouseEvent<HTMLButtonElement>,server:SavedServer) {
    const accepted=discoveryActivation.current;discoveryActivation.current=null;
    if(!accepted||accepted.kind!=='discover'||accepted.event!==event.nativeEvent||!event.nativeEvent.isTrusted||
      accepted.binding.server!==server||accepted.binding.button!==event.currentTarget||!canDiscover(server.endpoint))return;
    const {binding}=accepted,address=server.endpoint;
    const owns=()=>exactDiscoveryControl(binding)&&visibleDiscoveryAction(binding.button)&&ownerCurrent(binding)&&!pending.current&&!transferLease.current;
    if(!owns()||!inventoryCurrent(binding,owns)||!owns())return;
    setFormError('');closeManual();
    if(!owns())return;
    pendingManualRetirement.current=false;setManualRetired(false);
    const controller=new AbortController();
    const attempt=Object.freeze({endpoint:address,binding,controller});
    pending.current=attempt;discoveryReports.current.delete(address);
    setRunning(attempt);
    setResults(old=>{const next=new Map(old);next.delete(address);return next;});
    const identity=()=>pending.current===attempt&&!controller.signal.aborted&&ownerCurrent(binding)&&exactDiscoveryControl(binding);
    const current=()=>identity()&&inventoryCurrent(binding,identity)&&identity();
    try {
      const result=await discoverLocalMCP(address,controller.signal,current);
      if(current()){
        const report=Object.freeze({binding,result});
        discoveryReports.current.set(address,report);
        setResults(old=>reportIdentity(report)?new Map(old).set(address,{endpoint:address,report}):old);
      }
    } catch(error) {
      if(current())setResults(old=>ownerCurrent(binding)?new Map(old).set(address,{endpoint:address,error:
        error instanceof Error&&error.name!=='TimeoutError'&&error.name!=='TypeError'?error.message:'The local MCP discovery failed or timed out.'}):old);
    } finally {
      if(pending.current===attempt){
        pending.current=null;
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
    <SettingsSection title="MCP Servers" isVisible={visible} animateEntrance={false}>
      <div className="rounded-xl border border-border-subtle bg-bg-secondary p-4 text-sm text-text-secondary">
        Discover tools and inspect their schemas from a local Streamable HTTP MCP server you already started. Use literal 127.0.0.1 or [::1], a port from 1024–65535, and a clean path. Saving a server does not contact it.
        Discovery does not run tools or make them available to the agent. Qualifying contracts can be prepared for a separate, explicitly approved manual call or one selected normal-agent task. Remote servers, authentication and command-line servers are not supported here.
        <p className="mt-2 text-xs text-text-tertiary">Manual-call eligibility requires a complete, unambiguous tool list, supported bounded flat scalar inputs, and explicit server claims of read-only, nondestructive and closed-world behavior. Other unsupported metadata can also prevent preparation. These claims do not guarantee how a tool behaves.</p>
      </div>
      <div ref={discoveryHost} className="overflow-hidden rounded-xl border border-border-subtle bg-bg-tertiary">
        {saved.length === 0 && !storageError && <p className="px-4 py-6 text-sm text-text-tertiary">No MCP servers configured.</p>}
        <ul className="divide-y divide-border-subtle">
          {saved.map(server => {
            const outcome = results.get(server.endpoint);
            const receipt=outcome?.report;
            const report=receipt&&reportIdentity(receipt)?receipt.result:undefined;
            const supported = canDiscover(server.endpoint);
            return <li key={server.endpoint} data-local-mcp-row={server.endpoint} className="space-y-2 px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 data-local-mcp-name="" className="flex items-center gap-2 text-sm font-semibold text-text-primary"><Server size={14} className="text-accent-teal" />{server.name}</h3>
                  <p data-local-mcp-address="" className="mt-1 break-all font-mono text-xs text-text-tertiary">{server.endpoint}</p>
                </div>
                <div className="flex gap-2">
                  <button type="button" data-local-mcp-discover="" className={actionClass} disabled={!!running || !!transfer || !supported}
                      onClickCapture={event=>captureDiscovery(event,server)} onClick={event=>void discover(event,server)} aria-label={`Test and discover ${server.name}`}>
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
                  {report.tools.map((tool,index) => <li key={index} data-local-mcp-tool={index} className="min-w-0 break-words rounded-md border border-border-subtle p-2">
                    <p><span data-local-mcp-tool-name="" className="font-mono">{tool.name}</span>{tool.description && ` — ${tool.description}`}</p>
                    <details className="mt-1">
                      <summary className="cursor-pointer font-semibold text-text-primary" aria-label={`Inspect schemas for ${tool.name}`}>Inspect schemas</summary>
                      <div className="mt-2 space-y-2">
                        <p>Reported by the server, not verified. Schema references are not loaded.</p>
                        <SchemaPreview title="Input schema" schema={tool.inputSchema} />
                        <SchemaPreview title="Output schema" schema={tool.outputSchema} />
                      </div>
                    </details>
                    {tool.manual&&receipt ? <button type="button" data-local-mcp-prepare="" disabled={!!running || !!transfer || manual?.manifest===tool.manual} className={actionClass+' mt-2'}
                      onClickCapture={event=>captureManual(event,receipt,index)} onClick={event=>prepareManual(event,receipt,index)}>
                      Prepare manual call
                    </button> : <p className="mt-2 text-text-tertiary"><span className="font-semibold text-text-secondary">Inspection only.</span> This reported contract is outside the supported manual-call subset. You can inspect its schemas, but cannot prepare or run it here.</p>}
                    {manual && manual.report===receipt&&manual.manifest===tool.manual && <ManualMCPCall key={tool.name} manifest={manual.manifest} selectionSignal={manual.signal}
                      selectionCurrent={()=>manualLease.current?.signal===manual.signal&&!manual.signal.aborted&&currentReport(manual.report)&&manualLease.current?.signal===manual.signal&&!manual.signal.aborted}
                      onComposerDraft={onComposerDraft} onClose={()=>{if(manualLease.current?.signal===manual.signal)closeManual();}} />}
                  </li>)}
                </ul>
                {report.hasMoreTools && <p>Showing a limited preview from the first page.</p>}
                <p>{report.tools.some(tool=>tool.manual) ? 'Discovery did not run any tools. A separate reviewed call or selected agent task is required; discovered tools are never registered for unrestricted agent use.' : 'No tools were run or added to the agent.'}</p>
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
          {manualRetired&&<p role="status" className="mt-2 text-xs text-text-secondary">
            Manual MCP selection retired. If a call was already sent, the server may have run it; no retry was sent. Test and discover again.
          </p>}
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
