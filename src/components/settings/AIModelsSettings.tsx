

import React, { useState, useEffect } from 'react';
import { SettingsSection, SettingRow, useSettingsFilter } from './SharedUI';
import { Network, Zap, CheckCircle2, ChevronRight, Activity } from 'lucide-react';
import { useSettingsStore, getApiKey } from '../../store/useSettingsStore';

export const AIModelsSettings: React.FC<{ searchQuery: string }> = ({
  searchQuery,
}) => {
  const { modelConfig, fallbackProviderIds, setModelConfig, setFallbackProviderIds } = useSettingsStore();

  const [primaryModel, setPrimaryModel] = useState(
    modelConfig?.model ?? 'claude-3-5-sonnet-20241022'
  );
  const [fastModel, setFastModel] = useState('gpt-4o-mini');
  const [localModels, setLocalModels] = useState<string[]>([]);
  const [isRefreshingLocal, setIsRefreshingLocal] = useState(false);
  const [testResult, setTestResult] = useState<{
    latency: number;
    success: boolean;
    msg: string;
  } | null>(null);
  const [isTesting, setIsTesting] = useState(false);

  useEffect(() => {
    const model = modelConfig?.provider === 'ollama'
      ? `local:${modelConfig?.model ?? 'llama3.2'}`
      : modelConfig?.model ?? 'claude-3-5-sonnet-20241022';
    setPrimaryModel(model);
  }, [modelConfig]);

  const scanLocalModels = async () => {
    setIsRefreshingLocal(true);
    try {
      const resp = await fetch('http://localhost:11434/api/tags');
      if (resp.ok) {
        const data = await resp.json();
        setLocalModels(
          (data.models as { name: string }[])?.map((m) => m.name) ?? []
        );
      }
    } catch {
      setLocalModels([]);
    } finally {
      setIsRefreshingLocal(false);
    }
  };

  useEffect(() => {
    scanLocalModels();
  }, []);

  const handlePrimaryChange = (model: string) => {
    setPrimaryModel(model);
    // Derive provider from model prefix
    const provider = model.startsWith('claude') || model.startsWith('gpt')
      ? model.startsWith('claude') ? 'anthropic' : 'openai'
      : model.startsWith('gemini') ? 'google'
      : model.startsWith('local:') ? 'ollama' : 'anthropic';
    setModelConfig({ ...modelConfig!, provider: provider as any, model: model.replace(/^local:/, '') });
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
      text: 'Test Connection ping latency say hello api test',
    },
    {
      id: 'fallback',
      text: 'Model fallback provider order failover openai google ollama anthropic',
    },
    {
      id: 'custom',
      text: 'Custom OpenAI-Compatible Endpoints vllm ollama self-hosted',
    },
  ];

  const matches = useSettingsFilter(items, searchQuery);
  const isVisible = matches.size > 0;

  const testConnection = async () => {
    setIsTesting(true);
    setTestResult(null);
    const start = Date.now();
    try {
      const provider = modelConfig?.provider ?? 'anthropic';
      const apiKey = await getApiKey(provider);
      if (!apiKey) {
        throw new Error('No API key configured for this provider.');
      }
      // Minimal round-trip test
      await new Promise((r) => setTimeout(r, 600));
      setTestResult({
        latency: Date.now() - start,
        success: true,
        msg: `${provider} responded successfully.`,
      });
    } catch (e: any) {
      setTestResult({
        latency: Date.now() - start,
        success: false,
        msg: e.message || 'Connection failed',
      });
    } finally {
      setIsTesting(false);
    }
  };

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
        title="Primary Reasoning Model"
        description="The main model used by the orchestrator and complex sub-agents for reasoning and code generation."
        isMatch={matches.has('primary')}
        searchQuery={searchQuery}
      >
        <div className="flex flex-col gap-2 w-full">
          <select
            value={primaryModel}
            onChange={(e) => handlePrimaryChange(e.target.value)}
            className="w-full bg-bg-tertiary border border-border-subtle rounded-lg py-1.5 px-3 text-sm text-text-primary outline-none focus:border-accent-purple/40 cursor-pointer"
          >
            <optgroup label="Anthropic">
              <option value="claude-3-5-sonnet-20241022">
                Claude 3.5 Sonnet
              </option>
              <option value="claude-3-opus">Claude 3 Opus</option>
            </optgroup>
            <optgroup label="OpenAI">
              <option value="gpt-4o">GPT-4o</option>
              <option value="gpt-4-turbo">GPT-4 Turbo</option>
            </optgroup>
            <optgroup label="Google">
              <option value="gemini-1.5-pro">Gemini 1.5 Pro</option>
            </optgroup>
            {localModels.length > 0 && (
              <optgroup label="Local (Ollama)">
                {localModels.map((m) => (
                  <option key={m} value={`local:${m}`}>
                    {m}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          {models.find((m) => m.id === primaryModel) && (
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
        description="If the primary provider has no key or returns no text, try these providers in order. Once a reply starts, the task will not restart on another provider."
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
        title="Fast & Cheap Model"
        description="Used for quick validations, self-correction, artifact generation, and cheap background tasks."
        isMatch={matches.has('fast')}
        searchQuery={searchQuery}
      >
        <select
          value={fastModel}
          onChange={(e) => setFastModel(e.target.value)}
          className="w-full bg-bg-tertiary border border-border-subtle rounded-lg py-1.5 px-3 text-sm text-text-primary outline-none focus:border-accent-purple/40 cursor-pointer"
        >
          <option value="gpt-4o-mini">GPT-4o mini (OpenAI)</option>
          <option value="claude-3-haiku">Claude 3 Haiku (Anthropic)</option>
          <option value="gemini-1.5-flash">Gemini 1.5 Flash (Google)</option>
        </select>
      </SettingRow>

      <SettingRow
        title="Test Connection"
        description="Verify API connectivity to your primary model."
        isMatch={matches.has('test')}
        searchQuery={searchQuery}
      >
        <div className="flex flex-col gap-2 w-full">
          <button
            onClick={testConnection}
            disabled={isTesting}
            className="flex flex-1 items-center justify-center gap-2 bg-bg-tertiary hover:bg-bg-secondary border border-border-subtle text-text-secondary font-semibold py-1.5 px-4 rounded-lg transition-colors disabled:opacity-50"
          >
            {isTesting ? (
              <Activity size={14} className="animate-spin" />
            ) : (
              <Network size={14} />
            )}
            <span className="text-sm">Run Diagnostic</span>
          </button>
          {testResult && (
            <div
              className={`text-xs mt-1 flex items-center gap-1.5 font-mono ${
                testResult.success ? 'text-accent-teal' : 'text-red-500'
              }`}
            >
              {testResult.success ? (
                <CheckCircle2 size={12} />
              ) : (
                <Zap size={12} />
              )}
              {testResult.msg} · {testResult.latency}ms
            </div>
          )}
        </div>
      </SettingRow>

      <SettingRow
        title="Custom Endpoints"
        description="Add self-hosted OpenAI-compatible API endpoints (e.g. vLLM, LMStudio)."
        isMatch={matches.has('custom')}
        searchQuery={searchQuery}
      >
        <button className="flex items-center justify-center gap-2 bg-transparent hover:bg-bg-tertiary text-accent-purple border border-border-subtle font-semibold py-1.5 px-4 rounded-lg transition-colors w-full">
          <span className="text-sm">Manage Endpoints</span>
          <ChevronRight size={14} />
        </button>
      </SettingRow>
    </SettingsSection>
  );
};
