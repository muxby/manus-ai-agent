import { useEffect, useState, useSyncExternalStore } from 'react';
import { FolderOpen, Key, Shield, Database, Cpu } from 'lucide-react';
import { useAgentStore } from '../../store/useAgentStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { getWorkspace, revokeWorkspace, subscribeWorkspace } from '../../tools/workspace';
import { getOutputFolder, subscribeOutputFolder } from '../../tools/workspace/output';
import { permissionManager } from '../../agent-core/security/permissions';
import type { ToolPermission } from '../../db/schema';
import { forgetReviewedAgentGrants, isAgentGrant } from './rememberedAgentGrants';
import { SettingsSection, SettingRow, useSettingsFilter } from './SharedUI';
import type { SettingsCategory } from './SettingsView';

const sections = [
  {id:'read-folder',text:'Workspace read access privacy security revoke disconnect selected workspace read folder access'},
  {id:'output-folder',text:'Workspace output access privacy security desktop output folder new file permission'},
  {id:'approvals',text:'Remembered tool decisions privacy security remembered permission approvals revoke forget decisions'},
  {id:'model',text:'Model data destination privacy security cloud local Ollama model data transfer prompt provider inference'},
  {id:'credential',text:'Credential storage privacy security API keys credential secure storage keychain'},
  {id:'local-data',text:'Local saved content privacy security local stored chat session transcript notes history audit retention'},
];

const button = 'flex w-full items-center justify-center gap-2 rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-2 text-xs font-semibold text-text-secondary hover:text-text-primary disabled:opacity-40';
export function PrivacySettings({searchQuery,onOpenCategory}: {
  searchQuery:string; onOpenCategory:(category:SettingsCategory)=>void;
}) {
  const matches=useSettingsFilter(sections,searchQuery);
  const sessionId=useAgentStore(s=>s.currentSessionId), setView=useAgentStore(s=>s.setView);
  const provider=useSettingsStore(s=>s.modelConfig.provider);
  const onboarded=useSettingsStore(s=>s.onboarding_complete);
  const folder=useSyncExternalStore(subscribeWorkspace,()=>getWorkspace(sessionId));
  const output=useSyncExternalStore(subscribeOutputFolder,()=>getOutputFolder(sessionId));
  const [grants,setGrants]=useState(()=>permissionManager.getPermissions().filter(isAgentGrant));
  const [review,setReview]=useState<readonly ToolPermission[] | null>(null);
  const [status,setStatus]=useState('');
  useEffect(()=>{
    const refresh=(value:ToolPermission[])=>setGrants(value.filter(isAgentGrant));
    permissionManager.on('updated',refresh);
    refresh(permissionManager.getPermissions());
    return ()=>{permissionManager.off('updated',refresh);};
  },[]);
  useEffect(()=>{
    if (!matches.has('approvals')) setReview(null);
  },[matches]);
  function disconnectRead() {
    // Act only on the still-current selection shown in this page, not on a
    // different session or a replacement folder selected after rendering.
    if (!sessionId || !folder || useAgentStore.getState().currentSessionId!==sessionId || getWorkspace(sessionId)!==folder) {
      setStatus('The read-folder selection changed. Review the current selection first.');
      return;
    }
    revokeWorkspace(sessionId);
    setStatus('Read folder disconnected for this session. Previously read or sent data is not erased.');
  }
  function confirmForget() {
    if (!review) return;
    try {
      const removed=forgetReviewedAgentGrants(permissionManager,review);
      setStatus(removed
        ? `Forgot ${removed} remembered tool decision(s) from this app run. Existing actions are not cancelled.`
        : 'Those remembered tool decisions have already changed. Nothing new was forgotten.');
    } catch {
      setStatus('Could not finish forgetting those decisions. Review the remaining decisions.');
    } finally {setReview(null);}
  }

  return <SettingsSection title="Privacy & Security" isVisible={matches.size>0}>
    <SettingRow title="Workspace read access" description="View or disconnect the selected read folder for this session. Disconnecting prevents later reads through this selection; it does not erase data already read, sent, or saved."
      isMatch={matches.has('read-folder')} searchQuery={searchQuery}>
      <div className="w-full space-y-2">
        <p className="break-words text-xs text-text-tertiary">{folder ? `Read folder selected · ${folder.files.size} eligible text file(s)` : 'No read folder selected for this session.'}</p>
        <button type="button" className={button} disabled={!folder} onClick={disconnectRead}>Disconnect read folder</button>
      </div>
    </SettingRow>
    <SettingRow title="Workspace output access" description="Desktop text-file creation needs a selected output folder and fresh confirmation. Manage the selection from the workspace Options menu."
      isMatch={matches.has('output-folder')} searchQuery={searchQuery}>
      <div className="w-full space-y-2">
        <p className="text-xs text-text-tertiary">{output?'Output folder selected for this session.':'No output folder selected for this session.'}</p>
        <button type="button" className={button} onClick={()=>setView(onboarded?'workspace':'onboarding')}><FolderOpen size={14}/>{onboarded?'Open workspace':'Return to setup'}</button>
      </div>
    </SettingRow>
    <SettingRow title="Remembered tool decisions" description="Forget saved allow/deny decisions from this app run, without granting permission, stopping currently running actions, changing configuration, or deleting files. Future eligible actions must request approval again."
      isMatch={matches.has('approvals')} searchQuery={searchQuery}>
      <div className="w-full space-y-2">
        <p className="text-xs text-text-tertiary">{grants.length} remembered decision(s)</p>
        <button type="button" className={button} disabled={!grants.length || !!review} onClick={()=>{setStatus('');setReview(grants.map(g=>({...g})));}}>Forget remembered decisions</button>
        <button type="button" className={button} onClick={()=>onOpenCategory('tools')}><Shield size={14}/>Manage tool approvals</button>
      </div>
    </SettingRow>
    {matches.has('approvals') && review && <div aria-label="Confirm forgetting tool decisions" className="rounded-lg border border-border-subtle bg-bg-tertiary p-3 text-xs text-text-secondary">
      <p>Forget the {review.length} reviewed decision(s)? New decisions created after this confirmation opened will not be changed.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className={button + ' max-w-44'} onClick={confirmForget}>Confirm forget</button>
        <button type="button" className={button + ' max-w-44'} onClick={()=>setReview(null)}>Keep decisions</button>
      </div>
    </div>}
    {status && (matches.has('read-folder') || matches.has('approvals')) && <p role="status" className="text-xs text-text-secondary">{status}</p>}
    <SettingRow title="Model data destination" description="Task text and approved observations are sent to the configured model. A cloud provider processes data under its own policies; Manus uses the configured loopback service for Ollama, which may proxy data outside this computer. A listed model tag does not verify on-device execution or what a service keeps. Automatic chat context uses only eligible turns from the same session and exact configured provider, model and endpoint. Older chat without a recorded model remains visible but is not replayed."
      isMatch={matches.has('model')} searchQuery={searchQuery}>
      <div className="w-full space-y-2">
        <p className="text-xs text-text-tertiary">{provider==='ollama'?'Selected provider: Ollama loopback endpoint (downstream behavior not verified).':provider==='openai'||provider==='anthropic'||provider==='google'?'Selected provider: cloud model.':'Selected provider is not supported.'}</p>
        <button type="button" className={button} onClick={()=>onOpenCategory('models')}><Cpu size={14}/>Manage models</button>
      </div>
    </SettingRow>
    <SettingRow title="Credential storage" description="Supported installed desktop builds use the operating system keychain for cloud API keys. Browser preview does not provide a secure keychain. Manage or remove saved credentials in API Keys; this page does not read any keys."
      isMatch={matches.has('credential')} searchQuery={searchQuery}>
      <button type="button" className={button} onClick={()=>onOpenCategory('apikeys')}><Key size={14}/>Manage API keys</button>
    </SettingRow>
    <SettingRow title="Local saved content" description="Chats, session metadata, preferences and manual notes are saved in this app or browser profile, not encrypted by this application. Current-run Activity Log omits paths and payloads. Optional seven-day retained activity contains bounded metadata only; optional session recall stores eligible local excerpts. Deleting saved content is not secure erasure."
      isMatch={matches.has('local-data')} searchQuery={searchQuery}>
      <div className="w-full space-y-2">
        <button type="button" className={button} onClick={()=>onOpenCategory('storage')}><Database size={14}/>Manage memory notes</button>
        <button type="button" className={button} onClick={()=>onOpenCategory('audit')}><Shield size={14}/>View activity log</button>
      </div>
    </SettingRow>
  </SettingsSection>;
}
