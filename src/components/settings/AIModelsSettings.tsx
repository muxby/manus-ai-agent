

import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { SettingsSection, SettingRow, useSettingsFilter } from './SharedUI';
import { Network, Zap, CheckCircle2, ChevronRight, Activity } from 'lucide-react';
import { useSettingsStore, useCredentialActivityStore } from '../../store/useSettingsStore';
import { localInferenceOptions } from '../../providers/localInferenceOptions';
import { providerRegistry } from '../../providers/ProviderRegistry';
import { potentialProviderOrder } from './potentialProviderOrder';
import { secretManager } from '../../secrets/SecretManager';
import { checkModelSetup, modelChoiceNotice, type ModelSetupResult, type ModelSetupEndpoint, type ModelSetupScope, ModelSetupCheckOwner, sameModelSetupScope } from './checkModelSetup';
import { DEFAULT_OLLAMA_ENDPOINT, OllamaCatalogError, checkOllamaAvailability, discoverOllamaCatalog, ollamaCatalogMessage, selectedOllamaTag, resolveOllamaEndpointChoice, OllamaProbeOwner, availabilityFromCatalog, availabilityFromCatalogFailure, canonicalOllamaTag, type OllamaAvailability } from '../../providers/localOllama';

// These are menu choices, not a server-discovered catalog or availability check.
const cloudChoices = [
  { provider: 'anthropic', group: 'Anthropic', id: 'claude-3-5-sonnet-20241022', label: 'Claude 3.5 Sonnet' },
  { provider: 'anthropic', group: 'Anthropic', id: 'claude-3-opus', label: 'Claude 3 Opus' },
  { provider: 'openai', group: 'OpenAI', id: 'gpt-4o', label: 'GPT-4o' },
  { provider: 'openai', group: 'OpenAI', id: 'gpt-4-turbo', label: 'GPT-4 Turbo' },
  { provider: 'google', group: 'Google', id: 'gemini-1.5-pro', label: 'Gemini 1.5 Pro' },
];

type ScanControlFocus={scope:object;request:AbortController;cancel:HTMLButtonElement;find:HTMLButtonElement};

export const AIModelsSettings: React.FC<{ searchQuery: string; onManageEndpoints: () => void }> = ({
  searchQuery, onManageEndpoints,
}) => {
  const { modelConfig, providerAccessPoints, fallbackProviderIds, setModelConfig, setFallbackProviderIds } = useSettingsStore();
  const localOptionsForRun = localInferenceOptions(modelConfig);

  // Use the actual stored pair, including models configured in onboarding or an older build.
  // A saved out-of-menu ID is display-only; never infer a new provider from its spelling.
  const isLocal = modelConfig.provider === 'ollama';
  const savedCloud = !isLocal && !cloudChoices.some(c => c.provider === modelConfig.provider && c.id === modelConfig.model);
  const selectedLocalModel=isLocal?(selectedOllamaTag(modelConfig.model)??''):'';
  const primaryModel=isLocal?`local:${selectedLocalModel}`:modelConfig.model;
  const primaryOption=savedCloud?'saved-current-model':primaryModel;
  const primaryNotice=modelChoiceNotice(modelConfig.provider);
  const defaultEndpoint=providerRegistry.getProvider('ollama')?.baseUrl??DEFAULT_OLLAMA_ENDPOINT;
  const endpointChoice=resolveOllamaEndpointChoice(providerAccessPoints.ollama,isLocal?modelConfig.baseUrl:undefined,defaultEndpoint);
  const localAddress=endpointChoice.ok?endpointChoice.endpoint:'';
  const displayedLocalAddress=endpointChoice.ok?endpointChoice.endpoint:'Unconfirmed or invalid. Update it in Manage Endpoints.';
  // Status and catalogs below are scoped to this render's exact endpoint
  // and model choice rather than a previous answer for the same text.
  const [scan,setScan]=useState<{scope:object;request:AbortController;names:string[];message:string;state:'pending'|'ready'|'failed'|'cancelled'}>();
  const [localCheck,setLocalCheck]=useState<{scope:object;request:AbortController;answer?:OllamaAvailability;cancelled?:true}>();
  const liveEndpointMatches=(endpoint:string,model?:string)=>{
    const live=useSettingsStore.getState();
    const choice=resolveOllamaEndpointChoice(live.providerAccessPoints.ollama,live.modelConfig.provider==='ollama'?live.modelConfig.baseUrl:undefined,providerRegistry.getProvider('ollama')?.baseUrl??DEFAULT_OLLAMA_ENDPOINT);
    return choice.ok&&choice.endpoint===endpoint&&(model===undefined||(live.modelConfig.provider==='ollama'&&selectedOllamaTag(live.modelConfig.model)===model));
  };

  const handlePrimaryChange = (model: string) => {
    // A local model selection belongs to the same validated endpoint used
    // for discovery; never silently choose the default for an old address.
    if(model.startsWith('local:')){
      const tag=selectedOllamaTag(model);
      if(!endpointChoice.ok||!liveEndpointMatches(endpointChoice.endpoint)||!tag||(!localModels.includes(tag)&&tag!==selectedLocalModel))return;
    }
    const provider = model.startsWith('claude') || model.startsWith('gpt')
      ? model.startsWith('claude') ? 'anthropic' : 'openai'
      : model.startsWith('gemini') ? 'google'
      : model.startsWith('local:') ? 'ollama' : 'anthropic';
    setModelConfig({
      provider,
      model: model.replace(/^local:/, ''),
      baseUrl: provider==='ollama'?(endpointChoice.ok&&providerAccessPoints.ollama?.trim()?endpointChoice.endpoint:undefined):providerAccessPoints[provider]?.trim() || (modelConfig.provider === provider ? modelConfig.baseUrl : undefined),
    });
  };

  const fallbackProviders = ['anthropic', 'openai', 'google', 'ollama'];
  const potentialOrder = potentialProviderOrder(modelConfig.provider, fallbackProviderIds);
  const toggleFallbackProvider = (provider: string) => {
    setFallbackProviderIds(
      fallbackProviderIds.includes(provider)
        ? fallbackProviderIds.filter((item) => item !== provider)
        : [...fallbackProviderIds, provider]
    );
  };
  const moveFallbackProvider = (provider: string, direction: -1 | 1) => {
    const index = fallbackProviderIds.indexOf(provider);
    const nextIndex = index + direction;
    if (index < 0 || nextIndex < 0 || nextIndex >= fallbackProviderIds.length) return;
    const next = [...fallbackProviderIds];
    [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
    setFallbackProviderIds(next);
  };

  const items = [
    { id: 'local', text: 'Local Ollama no API key scan find install pull Qwen models laptop Windows availability connection ready' },
    {
      id: 'primary',
      text: 'Primary Reasoning Model main agent AI anthropic openai google gpt claude gemini',
    },
    {
      id: 'fast',
      text: 'Fast Model self-correction evaluation cheap tasks fast speed',
    },
    {
      id: 'test',
      text: 'Check Model Configuration local API key setup test connection availability',
    },
    {
      id: 'fallback',
      text: 'Model fallback provider order failover openai google ollama anthropic',
    },
    {
      id: 'custom',
      text: 'Provider API access points custom endpoints ollama localhost',
    },
  ];

  const matches = useSettingsFilter(items, searchQuery);
  const isVisible = matches.size > 0;

  const localSectionVisible=matches.has('local');
  const scanScope=useMemo(()=>({endpoint:localAddress,visible:localSectionVisible}),[localAddress,localSectionVisible]);
  const availabilityScope=useMemo(()=>({endpoint:localAddress,model:selectedLocalModel,visible:localSectionVisible}),
    [localAddress,selectedLocalModel,localSectionVisible]);
  const scanOwner=useMemo(()=>new OllamaProbeOwner(),[scanScope]);
  const availabilityOwner=useMemo(()=>new OllamaProbeOwner(),[availabilityScope]);
  const currentScan=scan?.scope===scanScope?scan:undefined;
  const localModels=currentScan?.state==='ready'?currentScan.names:[];
  // Display membership like the selected-tag availability check: a bare
  // saved alias and its :latest tag refer to the same eligible catalog entry.
  // Do not rewrite the saved model or broaden the exact selection guard.
  const listedLocalTags=new Set(localModels.map(canonicalOllamaTag));
  const absentFromCatalog=(model:string)=>currentScan?.state==='ready'&&!listedLocalTags.has(canonicalOllamaTag(model));
  const isRefreshingLocal=currentScan?.state==='pending';
  const localOptions=selectedLocalModel&&!localModels.includes(selectedLocalModel)?[selectedLocalModel,...localModels]:localModels;
  const currentLocalCheck=localCheck?.scope===availabilityScope?localCheck:undefined;
  const availability=currentLocalCheck?.answer;
  const localCheckCancelled=currentLocalCheck?.cancelled===true;
  const findScanButton=useRef<HTMLButtonElement>(null);
  const cancelScanButton=useRef<HTMLButtonElement>(null);
  // A Cancel button belongs to the exact committed pending request, not
  // merely its endpoint or an asynchronous callback's render closure.
  const committedScanFocus=useRef<ScanControlFocus|null>(null);
  const restoreScanFocus=useRef<ScanControlFocus|null>(null);
  useLayoutEffect(()=>()=>{committedScanFocus.current=null;restoreScanFocus.current=null;},[scanScope]);
  useLayoutEffect(()=>{
    if(currentScan?.state==='pending'){
      const cancel=cancelScanButton.current,find=findScanButton.current;
      committedScanFocus.current=scanScope.visible&&scanOwner.current(currentScan.request)&&cancel&&find
        ?{scope:scanScope,request:currentScan.request,cancel,find}:null;
      return;
    }
    committedScanFocus.current=null;
    const pending=restoreScanFocus.current;
    restoreScanFocus.current=null;
    if(!pending||!scanScope.visible||pending.scope!==scanScope||currentScan?.request!==pending.request||
      !liveEndpointMatches(scanScope.endpoint))return;
    const focused=document.activeElement;
    // Removal can leave focus at the document fallback. Never take focus
    // from another stable control chosen before this commit.
    if(focused!==pending.cancel&&focused!==document.body&&focused!==document.documentElement)return;
    const target=findScanButton.current;
    if(target===pending.find&&target.isConnected&&!target.disabled)target.focus({preventScroll:true});
  },[currentScan,scanScope,scanOwner]);
  const rememberScanFocus=(request:AbortController)=>{
    const committed=committedScanFocus.current;
    if(!committed||committed.scope!==scanScope||committed.request!==request||!scanOwner.current(request)||
      !liveEndpointMatches(scanScope.endpoint)||cancelScanButton.current!==committed.cancel||
      findScanButton.current!==committed.find||document.activeElement!==committed.cancel)return;
    restoreScanFocus.current=committed;
  };

  useEffect(()=>()=>scanOwner.cancel(),[scanOwner,scanScope]);
  const scanLocalModels=async()=>{
    if(!scanScope.visible||!scanScope.endpoint||!liveEndpointMatches(scanScope.endpoint))return;
    restoreScanFocus.current=null;
    const request=scanOwner.begin();
    const sameSelectedModel=!!availabilityScope.model&&liveEndpointMatches(scanScope.endpoint,availabilityScope.model);
    // This newer manual catalog request supersedes an older availability
    // result for the same selected model. Share its single response rather
    // than issuing another /api/tags check. Selection/unmount retain their
    // own scopes, and a newer explicit refresh owns a different request.
    if(sameSelectedModel){
      availabilityOwner.cancel();
      setLocalCheck({scope:availabilityScope,request});
    }
    const publishSelectedCheck=(answer:OllamaAvailability)=>{
      if(sameSelectedModel&&scanOwner.current(request)&&liveEndpointMatches(scanScope.endpoint,availabilityScope.model))
        setLocalCheck(previous=>previous?.scope===availabilityScope&&previous.request===request?{scope:availabilityScope,request,answer}:previous);
    };
    setScan({scope:scanScope,request,names:[],message:'',state:'pending'});
    try{
      const catalog=await discoverOllamaCatalog(scanScope.endpoint,request.signal);
      if(scanOwner.current(request)&&liveEndpointMatches(scanScope.endpoint)){
        rememberScanFocus(request);
        setScan(previous=>previous?.request===request?{scope:scanScope,request,names:catalog.tags,message:ollamaCatalogMessage(catalog),state:'ready'}:previous);
      }
      publishSelectedCheck(availabilityFromCatalog(catalog,availabilityScope.model));
    }catch(cause){
      if(scanOwner.current(request)){
        rememberScanFocus(request);
        setScan(previous=>previous?.request===request?{scope:scanScope,request,names:[],state:'failed',
          message:cause instanceof OllamaCatalogError?cause.message:`Could not reach Ollama at ${scanScope.endpoint}. Check that it is installed and running, then try again.`}:previous);
      }
      publishSelectedCheck(availabilityFromCatalogFailure(scanScope.endpoint,cause));
    }finally{scanOwner.finish(request);}
  };
  const cancelLocalScan=()=>{
    // Only the currently displayed explicit request may be cancelled. A
    // linked selected-tag check shares that request; an independent check
    // after a model/endpoint change is not owned by this cancel action.
    if(currentScan?.state!=='pending'||!scanOwner.current(currentScan.request)
      ||!liveEndpointMatches(scanScope.endpoint))return;
    const request=currentScan.request;
    rememberScanFocus(request);
    scanOwner.cancel();
    setScan(previous=>previous?.scope===scanScope&&previous.request===request
      ?{scope:scanScope,request,names:[],message:'Scan cancelled. No new model list was verified.',state:'cancelled'}:previous);
    setLocalCheck(previous=>previous?.scope===availabilityScope&&previous.request===request
      &&liveEndpointMatches(availabilityScope.endpoint,availabilityScope.model)
      ?{scope:availabilityScope,request,cancelled:true}:previous);
  };
  useEffect(()=>{
    if(!availabilityScope.visible||!availabilityScope.endpoint||!availabilityScope.model)return;
    const request=availabilityOwner.begin();
    setLocalCheck({scope:availabilityScope,request});
    // StrictMode or a hidden row can cancel before any probe is issued.
    const timer=window.setTimeout(()=>{
      if(!liveEndpointMatches(availabilityScope.endpoint,availabilityScope.model)){availabilityOwner.finish(request);return;}
      void checkOllamaAvailability(availabilityScope.endpoint,availabilityScope.model,request.signal).then(answer=>{
        if(availabilityOwner.current(request)&&liveEndpointMatches(availabilityScope.endpoint,availabilityScope.model))setLocalCheck(previous=>previous?.request===request?{scope:availabilityScope,request,answer}:previous);
      }).catch(()=>{/* cancelled */}).finally(()=>availabilityOwner.finish(request));
    },0);
    return ()=>{window.clearTimeout(timer);availabilityOwner.cancel();};
  },[availabilityOwner,availabilityScope]);

  return (
    <SettingsSection title="AI Models" isVisible={isVisible}>
      <SettingRow
        title="Local AI with Ollama"
        description="Discover model tags through the configured loopback Ollama endpoint without a Manus API key. A listed tag does not prove on-device inference."
        isMatch={localSectionVisible}
        searchQuery={searchQuery}
      >
        <div className="flex min-w-0 w-full flex-col gap-2">
          <button type="button" ref={findScanButton} onClick={scanLocalModels} disabled={!endpointChoice.ok||isRefreshingLocal}
            className="flex items-center justify-center gap-2 rounded-lg bg-accent-purple px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-accent-purple/90 disabled:opacity-50">
            <Network size={14} />
            {isRefreshingLocal ? 'Looking for local models…' : 'Find Ollama models'}
          </button>
          {isRefreshingLocal&&<button type="button" ref={cancelScanButton} onClick={cancelLocalScan}
            className="rounded-lg border border-border-subtle px-3 py-2 text-xs font-semibold text-text-secondary hover:bg-bg-tertiary">Cancel scan</button>}
          <span className="break-all text-xs text-text-tertiary">Access point: {displayedLocalAddress}</span>
          {endpointChoice.ok===false&&<p role="status" className="text-xs text-red-400">{endpointChoice.message}</p>}
          {currentScan&&currentScan.state!=='pending'&&<p role="status" className={`text-xs ${currentScan.state==='failed'?'text-red-400':'text-text-secondary'}`}>{currentScan.message}</p>}
          {localOptions.length > 0 && (
            <select aria-label="Choose a local Ollama model" value={selectedLocalModel} disabled={!endpointChoice.ok}
              onChange={(event) => event.target.value && handlePrimaryChange(`local:${event.target.value}`)}
              className="w-full rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-1.5 text-sm text-text-primary">
              <option value="" disabled>Choose a local model</option>
              {localOptions.map((model) => <option key={model} value={model} disabled={absentFromCatalog(model)}>{model}</option>)}
            </select>
          )}
          {isLocal&&!selectedLocalModel&&<p role="status" className="text-xs text-amber-300">Choose a listed Ollama model tag. No model check has been run.</p>}
          {selectedLocalModel && <>
            <span className="text-xs text-text-secondary">Primary model: {selectedLocalModel} (loopback, no Manus API key)</span>
            <label className="flex flex-col gap-1 text-xs text-text-secondary">
              Local response style
              <select aria-label="Local response style" value={localOptionsForRun.temperature}
                onChange={e => setModelConfig({ temperature: Number(e.target.value) })}
                className="rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-1.5 text-sm text-text-primary">
                <option value={0}>Repeatable (temperature 0)</option>
                <option value={0.7}>Balanced (0.7)</option>
                <option value={1}>More varied (1.0)</option>
                {![0, 0.7, 1].includes(localOptionsForRun.temperature) &&
                  <option value={localOptionsForRun.temperature}>Custom ({localOptionsForRun.temperature})</option>}
              </select>
              Repeatable favors the most likely next word; it does not guarantee a correct answer.
            </label>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p role="status" className={`text-xs ${availability?.kind === 'available' ? 'text-accent-teal' : availability ? 'text-red-400' : 'text-text-tertiary'}`}>
                {endpointChoice.ok?(availability?.message??(localCheckCancelled?'Selected model check cancelled. Availability was not verified. Use Check again to retry.':'Checking the selected model tag…')):'Confirm the endpoint before checking this tag.'}
              </p>
              {/* Explicit recheck reads the same catalog as Find. Replace both
                  the picker and selected-tag status from that single response. */}
              <button type="button" onClick={scanLocalModels} disabled={!endpointChoice.ok||(!availability&&!localCheckCancelled)||isRefreshingLocal}
                title="Refresh the model list and selected tag"
                className="text-xs font-semibold text-accent-purple hover:underline disabled:opacity-50">
                Check again
              </button>
            </div>
          </>}
          <details open={currentScan?.state==='failed'||undefined} className="text-xs text-text-secondary">
            <summary className="cursor-pointer font-semibold text-accent-purple">Ollama setup and Windows troubleshooting</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>Install and open <a className="underline" href="https://ollama.com/download" target="_blank" rel="noreferrer">Ollama</a>.</li>
              <li>In PowerShell or Terminal run <code>ollama pull qwen2.5:1.5b</code>.</li>
              <li>Click Find Ollama models, then choose <code>qwen2.5:1.5b</code>.</li>
            </ol>
            <p className="mt-2">On Windows, if Ollama is running and discovery still fails, add <code>http://tauri.localhost</code> to your user <code>OLLAMA_ORIGINS</code> variable (comma-separated if other origins exist). Then quit Ollama from the system tray, reopen it, and scan again. Do not use a wildcard or change the listening host.</p>
          </details>
        </div>
      </SettingRow>

      <SettingRow
        title="Primary Reasoning Model"
        description="The main model preference for tasks and optional sequential text-only draft reviews or utility input suggestions. Reviewers do not run tools or choose their own providers."
        isMatch={matches.has('primary')}
        searchQuery={searchQuery}
      >
        <div className="flex flex-col gap-2 w-full">
          <select
            aria-label="Primary reasoning model"
            aria-describedby={primaryNotice?'primary-model-choice-notice':undefined}
            value={primaryOption}
            onChange={(e) => handlePrimaryChange(e.target.value)}
            className="w-full bg-bg-tertiary border border-border-subtle rounded-lg py-1.5 px-3 text-sm text-text-primary outline-none focus:border-accent-purple/40 cursor-pointer"
          >
            {isLocal&&!selectedLocalModel&&<option value="local:" disabled>Choose an Ollama model tag</option>}
            {savedCloud && (
              <option value="saved-current-model" disabled>
                {modelConfig.provider}: {modelConfig.model || 'No model configured'} (currently configured)
              </option>
            )}
            {['Anthropic','OpenAI','Google'].map(group => (
              <optgroup key={group} label={group}>
                {cloudChoices.filter(c => c.group === group).map(c => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </optgroup>
            ))}
            {localOptions.length > 0 && (
              <optgroup label="Local (Ollama)">
                {localOptions.map((m) => (
                  <option key={m} value={`local:${m}`} disabled={!endpointChoice.ok||absentFromCatalog(m)}>
                    {m}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          {primaryNotice && <p id="primary-model-choice-notice" className="text-xs text-text-tertiary leading-relaxed">{primaryNotice}</p>}
        </div>
      </SettingRow>

      <SettingRow
        title="Model Fallback Order"
        description="Cloud-primary tasks may try these providers before a reply starts. If Ollama is primary, Manus sends to its configured loopback endpoint and never switches to a cloud fallback. Endpoint downstream behavior is not verified."
        isMatch={matches.has('fallback')}
        searchQuery={searchQuery}
      >
        <div className="flex w-full flex-col gap-2">
          <div role="group" aria-label="Potential provider order for current primary" className="space-y-1 rounded-lg border border-border-subtle p-2 text-xs text-text-secondary">
            <p className="font-semibold text-text-primary">Potential provider order</p>
            {potentialOrder ? <>
              <ol className="list-decimal space-y-1 pl-4">
                {potentialOrder.map((provider, index) => <li key={provider}>
                  <span className="font-medium capitalize">{provider}</span> · {index === 0 ? 'primary' : 'fallback'}
                </li>)}
              </ol>
              <p>{isLocal ? 'Ollama primary considers only Ollama. Saved fallback preferences below do not apply to this primary.'
                : 'Primary appears once, even if saved below. Unsupported saved providers are omitted.'}</p>
            </> : <p>Choose a supported primary provider before previewing an order.</p>}
            <p className="text-text-tertiary">This is a settings preview, not a readiness check or authorization to send a task. Actual runs may skip candidates or stop; endpoint validity, model access and downstream inference are not verified here.</p>
          </div>
          <p className="text-xs text-text-tertiary">Saved fallback preferences</p>
          <div className="grid grid-cols-2 gap-2">
            {fallbackProviders.map((provider) => {
              const enabled = fallbackProviderIds.includes(provider);
              const order = fallbackProviderIds.indexOf(provider);
              return (
                <button
                  key={provider}
                  onClick={() => toggleFallbackProvider(provider)}
                  className={`rounded-lg border px-3 py-2 text-left text-xs font-semibold capitalize transition-colors ${
                    enabled
                      ? 'border-accent-teal/40 bg-accent-teal/10 text-text-secondary'
                      : 'border-border-subtle bg-bg-tertiary text-text-tertiary hover:text-text-secondary'
                  }`}
                  type="button"
                >
                  {enabled ? `${order + 1}. ${provider}` : provider}
                </button>
              );
            })}
          </div>
          {fallbackProviderIds.length > 0 && (
            <div className="space-y-1">
              {fallbackProviderIds.map((provider) => (
                <div key={provider} className="flex items-center justify-between rounded-lg bg-bg-tertiary px-2 py-1.5">
                  <span className="text-xs font-medium capitalize text-text-secondary">{provider}</span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => moveFallbackProvider(provider, -1)}
                      className="rounded border border-border-subtle px-2 py-0.5 text-[10px] text-text-tertiary hover:text-text-secondary"
                      type="button"
                    >
                      Up
                    </button>
                    <button
                      onClick={() => moveFallbackProvider(provider, 1)}
                      className="rounded border border-border-subtle px-2 py-0.5 text-[10px] text-text-tertiary hover:text-text-secondary"
                      type="button"
                    >
                      Down
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </SettingRow>

      <SettingRow
        title="Helper model"
        description="Helpers use the same model as the active run. A separate fast model cannot be configured."
        isMatch={matches.has('fast')}
        searchQuery={searchQuery}
      >
        <span className="text-xs text-text-tertiary">Uses the active model</span>
      </SettingRow>

      {modelConfig.provider !== 'ollama' && <SettingRow
        title="Model Configuration Check"
        description="Verify local settings and credential presence. Cloud service availability is not tested, and no inference is run."
        isMatch={modelConfig.provider !== 'ollama' && matches.has('test')}
        searchQuery={searchQuery}
      >
        <ModelSetupCheck
          key={JSON.stringify([modelConfig.provider, modelConfig.model, providerAccessPoints[modelConfig.provider], modelConfig.baseUrl])}
          provider={modelConfig.provider}
          model={modelConfig.model}
          endpoint={{bound:providerAccessPoints[modelConfig.provider],legacy:modelConfig.baseUrl,defaultEndpoint:providerRegistry.getProvider(modelConfig.provider)?.baseUrl}}
        />
      </SettingRow>}

      <SettingRow
        title="Provider Endpoints"
        description="Set the access point for a supported provider, including local Ollama."
        isMatch={matches.has('custom')}
        searchQuery={searchQuery}
      >
        <button type="button" onClick={onManageEndpoints} className="flex items-center justify-center gap-2 bg-transparent hover:bg-bg-tertiary text-accent-purple border border-border-subtle font-semibold py-1.5 px-4 rounded-lg transition-colors w-full">
          <span className="text-sm">Manage Endpoints</span>
          <ChevronRight size={14} />
        </button>
      </SettingRow>
    </SettingsSection>
  );
};

// Key the component by provider and model so a stale credential lookup cannot
// publish a result for a different model after the user changes the selection.
function ModelSetupCheck({ provider, model, endpoint }: { provider: string; model: string; endpoint:ModelSetupEndpoint }) {
  const presence=useSettingsStore(s=>s.apiKeys[provider]);
  const activity=useCredentialActivityStore(s=>s.byProvider.get(provider));
  const scope:ModelSetupScope={presence,activity};
  const liveScope=():ModelSetupScope=>{
    const state=useSettingsStore.getState();
    return {presence:state.apiKeys[provider],activity:useCredentialActivityStore.getState().byProvider.get(provider)};
  };
  const owner=useRef(new ModelSetupCheckOwner()).current;
  const [probe,setProbe]=useState<{scope:ModelSetupScope;result?:ModelSetupResult}>();
  const visible=probe&&sameModelSetupScope(probe.scope,scope)?probe:undefined;
  const result=visible?.result;
  const checking=!!visible&&!visible.result;
  const changing=!!activity?.pending;
  useEffect(()=>()=>owner.cancel(),[owner]);

  const check = async () => {
    const ticket=owner.begin(scope,liveScope());
    if(!ticket)return;
    setProbe({scope});
    try {
      const result=await checkModelSetup(provider, model, id => secretManager.hasSecret(id),endpoint);
      if(owner.owns(ticket,liveScope()))setProbe({scope,result});
    } catch {
      if(owner.owns(ticket,liveScope()))setProbe({scope,result:{ready:false,message:'Could not check local configuration. The provider was not contacted.'}});
    } finally {
      owner.finish(ticket);
    }
  };

  return (
    <div className="flex flex-col gap-2 w-full">
      <button
        type="button"
        onClick={check}
        disabled={checking||changing}
        className="flex flex-1 items-center justify-center gap-2 bg-bg-tertiary hover:bg-bg-secondary border border-border-subtle text-text-secondary font-semibold py-1.5 px-4 rounded-lg transition-colors disabled:opacity-50"
      >
        {checking ? <Activity size={14} className="animate-spin" /> : <Network size={14} />}
        <span className="text-sm">Check local configuration</span>
      </button>
      {changing && <p role="status" className="text-xs text-text-tertiary">A keychain change is in progress. Check local configuration again afterward.</p>}
      {!changing && probe&&!visible && <p role="status" className="text-xs text-text-tertiary">Credential status changed. Check local configuration again.</p>}
      {result && (
        <div role="status" className={`text-xs mt-1 flex items-center gap-1.5 font-mono ${result.ready ? 'text-accent-teal' : 'text-red-500'}`}>
          {result.ready ? <CheckCircle2 size={12} /> : <Zap size={12} />}
          {result.message}
        </div>
      )}
    </div>
  );
}
