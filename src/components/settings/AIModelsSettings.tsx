

import React, { useState, useEffect } from 'react';
import { SettingsSection, SettingRow, useSettingsFilter } from './SharedUI';
import { Network, Zap, CheckCircle2, ChevronRight, Activity } from 'lucide-react';
import { useSettingsStore } from '../../store/useSettingsStore';
import { localInferenceOptions } from '../../providers/localInferenceOptions';
import { secretManager } from '../../secrets/SecretManager';
import { checkModelSetup, type ModelSetupResult } from './checkModelSetup';
import { DEFAULT_OLLAMA_ENDPOINT, OllamaCatalogError, checkOllamaAvailability, discoverOllamaModels, localOllamaEndpoint, type OllamaAvailability } from '../../providers/localOllama';

// These are menu choices, not a server-discovered catalog or availability check.
const cloudChoices = [
  { provider: 'anthropic', group: 'Anthropic', id: 'claude-3-5-sonnet-20241022', label: 'Claude 3.5 Sonnet' },
  { provider: 'anthropic', group: 'Anthropic', id: 'claude-3-opus', label: 'Claude 3 Opus' },
  { provider: 'openai', group: 'OpenAI', id: 'gpt-4o', label: 'GPT-4o' },
  { provider: 'openai', group: 'OpenAI', id: 'gpt-4-turbo', label: 'GPT-4 Turbo' },
  { provider: 'google', group: 'Google', id: 'gemini-1.5-pro', label: 'Gemini 1.5 Pro' },
];

export const AIModelsSettings: React.FC<{ searchQuery: string; onManageEndpoints: () => void }> = ({
  searchQuery, onManageEndpoints,
}) => {
  const { modelConfig, providerAccessPoints, fallbackProviderIds, setModelConfig, setFallbackProviderIds } = useSettingsStore();
  const localOptionsForRun = localInferenceOptions(modelConfig);

  // Use the actual stored pair, including models configured in onboarding or an older build.
  // A saved out-of-menu ID is display-only; never infer a new provider from its spelling.
  const isLocal = modelConfig.provider === 'ollama';
  const savedCloud = !isLocal && !cloudChoices.some(c => c.provider === modelConfig.provider && c.id === modelConfig.model);
  const primaryModel = isLocal ? `local:${modelConfig.model}` : modelConfig.model;
  const primaryOption = savedCloud ? 'saved-current-model' : primaryModel;
  const [isRefreshingLocal, setIsRefreshingLocal] = useState(false);
  const [scan, setScan] = useState<{ address: string; names: string[]; message: string; failed: boolean }>();
  const localAddress = providerAccessPoints.ollama?.trim() || DEFAULT_OLLAMA_ENDPOINT;
  let displayedLocalAddress: string;
  try { displayedLocalAddress = localOllamaEndpoint(localAddress); }
  catch { displayedLocalAddress = 'Invalid. Update it under Provider Endpoints.'; }
  const currentScan = scan?.address === localAddress ? scan : undefined;
  const localModels = currentScan?.names ?? [];
  const scanLocalModels = async () => {
    setIsRefreshingLocal(true);
    setScan(undefined);
    try {
      const names = await discoverOllamaModels(localAddress);
      setScan({ address: localAddress, names, failed: false, message: names.length
        ? `Found ${names.length} local model(s).`
        : 'Ollama is running, but no models are installed. Pull a model and scan again.' });
    } catch (cause) {
      let address = localAddress;
      let message = cause instanceof OllamaCatalogError ? cause.message : '';
      try { address = localOllamaEndpoint(localAddress); }
      catch (error) { message = error instanceof Error ? error.message : 'Save a valid local Ollama access point.'; }
      setScan({ address: localAddress, names: [], failed: true, message: message ||
        `Could not reach Ollama at ${address}. Check that it is installed and running, then try again.` });
    } finally {
      setIsRefreshingLocal(false);
    }
  };

  const selectedLocalModel = isLocal ? modelConfig.model : '';
  const [localCheck, setLocalCheck] = useState<{ address: string; model: string; answer: OllamaAvailability }>();
  const [localRecheck, setLocalRecheck] = useState(0);
  const availability = localCheck?.address === localAddress && localCheck.model === selectedLocalModel
    ? localCheck.answer : undefined;

  const localOptions = selectedLocalModel && !localModels.includes(selectedLocalModel)
    ? [selectedLocalModel, ...localModels]
    : localModels;

  const handlePrimaryChange = (model: string) => {
    // Derive provider from model prefix
    const provider = model.startsWith('claude') || model.startsWith('gpt')
      ? model.startsWith('claude') ? 'anthropic' : 'openai'
      : model.startsWith('gemini') ? 'google'
      : model.startsWith('local:') ? 'ollama' : 'anthropic';
    setModelConfig({
      provider,
      model: model.replace(/^local:/, ''),
      baseUrl: providerAccessPoints[provider]?.trim() || (modelConfig.provider === provider ? modelConfig.baseUrl : undefined),
    });
  };

  const fallbackProviders = ['anthropic', 'openai', 'google', 'ollama'];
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

  const localSectionVisible = matches.has('local');
  useEffect(() => {
    if (!localSectionVisible || !selectedLocalModel) return;
    const controller = new AbortController();
    setLocalCheck(undefined);
    // Defer dispatch so StrictMode replay (or a discarded Settings view)
    // can cancel the first setup before it issues a redundant request.
    const timer = window.setTimeout(() => {
      void checkOllamaAvailability(localAddress, selectedLocalModel, controller.signal).then(answer => {
        if (!controller.signal.aborted) setLocalCheck({ address: localAddress, model: selectedLocalModel, answer });
      }).catch(() => { /* stale or cancelled */ });
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [localSectionVisible, localAddress, selectedLocalModel, localRecheck]);

  const models = [
    {
      id: 'claude-3-5-sonnet-20241022',
      name: 'Claude 3.5 Sonnet',
      provider: 'Anthropic',
      context: '200K',
      price: '$3/$15',
      flags: ['Vision', 'Code'],
    },
    {
      id: 'claude-3-opus',
      name: 'Claude 3 Opus',
      provider: 'Anthropic',
      context: '200K',
      price: '$15/$75',
      flags: ['Vision', 'Reasoning'],
    },
    {
      id: 'gpt-4o',
      name: 'GPT-4o',
      provider: 'OpenAI',
      context: '128K',
      price: '$5/$15',
      flags: ['Vision', 'Code', 'Function Calling'],
    },
    {
      id: 'gpt-4o-mini',
      name: 'GPT-4o mini',
      provider: 'OpenAI',
      context: '128K',
      price: '$0.15/$0.6',
      flags: ['Function Calling'],
    },
    {
      id: 'gemini-1.5-pro',
      name: 'Gemini 1.5 Pro',
      provider: 'Google',
      context: '2M',
      price: '$1.25/$5',
      flags: ['Vision', 'Extended Context'],
    },
  ];

  return (
    <SettingsSection title="AI Models" isVisible={isVisible}>
      <SettingRow
        title="Local AI with Ollama"
        description="Run models on this computer without an API key. Discover Ollama before picking a model from the list."
        isMatch={localSectionVisible}
        searchQuery={searchQuery}
      >
        <div className="flex min-w-0 w-full flex-col gap-2">
          <button type="button" onClick={scanLocalModels} disabled={isRefreshingLocal}
            className="flex items-center justify-center gap-2 rounded-lg bg-accent-purple px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-accent-purple/90 disabled:opacity-50">
            <Network size={14} />
            {isRefreshingLocal ? 'Looking for local models…' : 'Find Ollama models'}
          </button>
          <span className="break-all text-xs text-text-tertiary">{`Access point: ${displayedLocalAddress}`}</span>
          {currentScan && <p role="status" className={`text-xs ${currentScan.failed ? 'text-red-400' : 'text-text-secondary'}`}>{currentScan.message}</p>}
          {localOptions.length > 0 && (
            <select aria-label="Choose a local Ollama model" value={selectedLocalModel}
              onChange={(event) => event.target.value && handlePrimaryChange(`local:${event.target.value}`)}
              className="w-full rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-1.5 text-sm text-text-primary">
              <option value="" disabled>Choose a local model</option>
              {localOptions.map((model) => <option key={model} value={model}>{model}</option>)}
            </select>
          )}
          {selectedLocalModel && <>
            <span className="text-xs text-text-secondary">{`Primary model: ${selectedLocalModel} (local, no API key)`}</span>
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
                {availability?.message ?? 'Checking selected local model…'}
              </p>
              <button type="button" onClick={() => setLocalRecheck(n => n + 1)} disabled={!availability}
                className="text-xs font-semibold text-accent-purple hover:underline disabled:opacity-50">
                Check again
              </button>
            </div>
          </>}
          <details open={currentScan?.failed || undefined} className="text-xs text-text-secondary">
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
        description="The main model used by the orchestrator and complex sub-agents for reasoning and code generation."
        isMatch={matches.has('primary')}
        searchQuery={searchQuery}
      >
        <div className="flex flex-col gap-2 w-full">
          <select
            aria-label="Primary reasoning model"
            value={primaryOption}
            onChange={(e) => handlePrimaryChange(e.target.value)}
            className="w-full bg-bg-tertiary border border-border-subtle rounded-lg py-1.5 px-3 text-sm text-text-primary outline-none focus:border-accent-purple/40 cursor-pointer"
          >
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
                  <option key={m} value={`local:${m}`}>
                    {m}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          {!savedCloud && models.find((m) => m.id === primaryModel) && (
            <div className="flex items-center gap-2 mt-1">
              {models
                .find((m) => m.id === primaryModel)!
                .flags.map((f) => (
                  <span
                    key={f}
                    className="text-[9px] uppercase tracking-wider font-bold bg-accent-purple/10 text-accent-purple px-1.5 py-0.5 rounded"
                  >
                    {f}
                  </span>
                ))}
              <span className="text-[10px] text-text-tertiary ml-auto font-mono">
                ctx:{' '}
                {models.find((m) => m.id === primaryModel)!.context}
              </span>
            </div>
          )}
        </div>
      </SettingRow>

      <SettingRow
        title="Model Fallback Order"
        description="Cloud-primary tasks may try these providers before a reply starts. If Ollama is primary, tasks stay local and never switch to a cloud fallback."
        isMatch={matches.has('fallback')}
        searchQuery={searchQuery}
      >
        <div className="flex w-full flex-col gap-2">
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
          key={JSON.stringify([modelConfig.provider, modelConfig.model])}
          provider={modelConfig.provider}
          model={modelConfig.model}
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
function ModelSetupCheck({ provider, model }: { provider: string; model: string }) {
  const [result, setResult] = useState<ModelSetupResult | null>(null);
  const [checking, setChecking] = useState(false);

  const check = async () => {
    setChecking(true);
    setResult(null);
    try {
      setResult(await checkModelSetup(provider, model, id => secretManager.hasSecret(id)));
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="flex flex-col gap-2 w-full">
      <button
        type="button"
        onClick={check}
        disabled={checking}
        className="flex flex-1 items-center justify-center gap-2 bg-bg-tertiary hover:bg-bg-secondary border border-border-subtle text-text-secondary font-semibold py-1.5 px-4 rounded-lg transition-colors disabled:opacity-50"
      >
        {checking ? <Activity size={14} className="animate-spin" /> : <Network size={14} />}
        <span className="text-sm">Check local configuration</span>
      </button>
      {result && (
        <div role="status" className={`text-xs mt-1 flex items-center gap-1.5 font-mono ${result.ready ? 'text-accent-teal' : 'text-red-500'}`}>
          {result.ready ? <CheckCircle2 size={12} /> : <Zap size={12} />}
          {result.message}
        </div>
      )}
    </div>
  );
}
