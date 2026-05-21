

import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Cloud, Server, Key, AlertCircle, CheckCircle2 } from 'lucide-react';
import { useSettingsStore, getApiKey } from '../../store/useSettingsStore';
import { ModelConfig } from '../../agent-core/types';

type Selection = 'cloud' | 'local' | 'both' | null;

const PROVIDER_MAP: Record<string, ModelConfig['provider']> = {
  cloud: 'anthropic',
  local: 'ollama',
  both: 'anthropic',
};

const MODEL_MAP: Record<string, string> = {
  cloud: 'claude-3-5-sonnet-20241022',
  local: 'llama3.2',
  both: 'claude-3-5-sonnet-20241022',
};

export const ModelStep: React.FC<{ onNext: () => void }> = ({ onNext }) => {
  const { setModelConfig, setApiKey } = useSettingsStore();

  const [selected, setSelected] = useState<Selection>(null);
  const [anthropicKey, setAnthropicKey] = useState('');
  const [keyStatus, setKeyStatus] = useState<Record<string, 'idle' | 'testing' | 'saved' | 'invalid'>>({});
  const [localStatus, setLocalStatus] = useState<'idle' | 'checking' | 'found' | 'error'>('idle');
  const [saving, setSaving] = useState(false);
  const [localModel, setLocalModel] = useState('');

  const validateKey = (val: string): 'idle' | 'saved' | 'invalid' => {
    if (!val) return 'idle';
    return val.length >= 20 ? 'saved' : 'invalid';
  };

  const handleTestKey = async (provider: string, val: string) => {
    if (!val) {
      setKeyStatus((prev) => ({ ...prev, [provider]: 'idle' }));
      return;
    }
    setKeyStatus((prev) => ({ ...prev, [provider]: 'testing' }));
    try {
      const stored = await getApiKey(provider);
      setKeyStatus((prev) => ({
        ...prev,
        [provider]: stored ? 'saved' : validateKey(val),
      }));
    } catch {
      setKeyStatus((prev) => ({ ...prev, [provider]: validateKey(val) }));
    }
  };

  const handleTestLocal = async () => {
    setLocalStatus('checking');
    try {
      const resp = await fetch('http://localhost:11434/api/tags');
      if (resp.ok) {
        const data = await resp.json() as { models?: { name: string }[] };
        const models = data.models ?? [];
        setLocalModel(models[0]?.name ?? 'available');
        setLocalStatus('found');
      } else {
        setLocalStatus('error');
      }
    } catch {
      setLocalStatus('error');
    }
  };

  const handleContinue = async () => {
    if (!selected) return;
    setSaving(true);

    const provider = PROVIDER_MAP[selected] ?? 'anthropic';
    const model = MODEL_MAP[selected] ?? 'claude-3-5-sonnet-20241022';

    const config: ModelConfig = { provider, model };
    if (provider === 'ollama' && localModel) {
      config.baseUrl = 'http://localhost:11434';
    }
    setModelConfig(config);

    if ((selected === 'cloud' || selected === 'both') && anthropicKey.trim()) {
      try {
        await setApiKey('anthropic', anthropicKey.trim());
      } catch { /* runtime will report if key is bad */ }
    }

    setSaving(false);
    onNext();
  };

  const needsCloudKey = selected === 'cloud' || selected === 'both';
  const keyHasContent = anthropicKey.trim().length > 0;
  const keyLooksValid = keyStatus['anthropic'] === 'saved';

  const cloudSel = selected === 'cloud';
  const localSel = selected === 'local';
  const bothSel = selected === 'both';

  return (
    <div className="w-full max-w-4xl mx-auto space-y-8">
      <div className="text-center space-y-3">
        <h2 className="text-3xl font-bold tracking-tight">
          Choose Your AI Brain
        </h2>
        <p className="text-text-tertiary">
          Select where Manus will run its reasoning model.
        </p>
      </div>

      {/* Provider cards */}
      <div className="grid grid-cols-3 gap-6">
        {/* Cloud */}
        <button
          onClick={() => setSelected('cloud')}
          className={`p-6 text-left border rounded-2xl transition-all relative ${
            cloudSel
              ? 'border-accent-purple bg-accent-purple/5 ring-1 ring-accent-purple'
              : 'border-border-subtle bg-bg-secondary hover:border-gray-500'
          }`}
        >
          <Cloud
            size={32}
            className={`mb-4 ${cloudSel ? 'text-accent-purple' : 'text-text-tertiary'}`}
          />
          <h3 className="font-bold text-lg mb-2">Cloud Models</h3>
          <p className="text-sm text-text-tertiary">
            Anthropic Claude or OpenAI GPT. Most capable, requires API keys.
          </p>
        </button>

        {/* Local */}
        <button
          onClick={() => setSelected('local')}
          className={`p-6 text-left border rounded-2xl transition-all relative ${
            localSel
              ? 'border-amber-500 bg-amber-500/5 ring-1 ring-amber-500'
              : 'border-border-subtle bg-bg-secondary hover:border-gray-500'
          }`}
        >
          <Server
            size={32}
            className={`mb-4 ${localSel ? 'text-amber-500' : 'text-text-tertiary'}`}
          />
          <h3 className="font-bold text-lg mb-2">Local Models</h3>
          <p className="text-sm text-text-tertiary">
            Ollama on your machine. Private, offline, zero API cost.
          </p>
        </button>

        {/* Both */}
        <button
          onClick={() => setSelected('both')}
          className={`p-6 text-left border rounded-2xl transition-all relative ${
            bothSel
              ? 'border-emerald-500 bg-emerald-500/5 ring-1 ring-emerald-500'
              : 'border-border-subtle bg-bg-secondary hover:border-gray-500'
          }`}
        >
          <div className="absolute -top-3 right-4 bg-emerald-500 text-black text-[10px] font-bold px-2 py-1 rounded-full">
            RECOMMENDED
          </div>
          <div className="flex gap-2 mb-4">
            <Cloud
              size={32}
              className={bothSel ? 'text-emerald-500' : 'text-text-tertiary'}
            />
            <Server
              size={32}
              className={bothSel ? 'text-emerald-500' : 'text-text-tertiary'}
            />
          </div>
          <h3 className="font-bold text-lg mb-2">Both (Hybrid)</h3>
          <p className="text-sm text-text-tertiary">
            Fast local for simple tasks, powerful cloud for complex reasoning.
          </p>
        </button>
      </div>

      {/* Config panel */}
      <motion.div
        initial={false}
        animate={{ opacity: selected ? 1 : 0 }}
        className="overflow-hidden"
      >
        <div className="bg-bg-secondary border border-border-subtle rounded-2xl p-6 mt-4 space-y-6">
          {/* Cloud / Anthropic key */}
          {needsCloudKey && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 border-b border-border-subtle pb-2">
                <Key size={16} className="text-text-secondary" />
                <h4 className="font-semibold">Anthropic API Key (Claude)</h4>
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-medium text-text-secondary">
                    sk-ant-api03-...
                  </span>
                  <a
                    href="https://console.anthropic.com/"
                    target="_blank"
                    rel="noreferrer"
                    className="text-accent-purple hover:underline"
                  >
                    Get key →
                  </a>
                </div>
                <div className="relative">
                  <input
                    type="password"
                    placeholder="sk-ant-api03-..."
                    value={anthropicKey}
                    onChange={(e) => setAnthropicKey(e.target.value)}
                    onBlur={(e) => handleTestKey('anthropic', e.target.value)}
                    className="w-full bg-bg-tertiary border border-border-subtle rounded-lg px-3 py-2 text-sm outline-none focus:border-accent-purple pr-10 font-mono"
                  />
                  {keyStatus['anthropic'] === 'testing' && (
                    <div className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 border-2 border-accent-purple border-t-transparent rounded-full animate-spin" />
                  )}
                  {keyStatus['anthropic'] === 'saved' && (
                    <CheckCircle2
                      size={16}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-accent-teal"
                    />
                  )}
                  {keyStatus['anthropic'] === 'invalid' && (
                    <AlertCircle
                      size={16}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-red-500"
                    />
                  )}
                </div>
                {keyStatus['anthropic'] === 'saved' && (
                  <p className="text-[11px] text-accent-teal mt-1">
                    Key looks valid — will be saved to keychain on Continue.
                  </p>
                )}
                {keyStatus['anthropic'] === 'invalid' && (
                  <p className="text-[11px] text-red-400 mt-1">
                    Key seems too short. Check your API key.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Local / Ollama */}
          {(localSel || bothSel) && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 border-b border-border-subtle pb-2">
                <Server size={16} className="text-text-secondary" />
                <h4 className="font-semibold">Ollama Local Setup</h4>
              </div>
              <div className="flex flex-col gap-4">
                <p className="text-sm text-text-tertiary">
                  Ensure Ollama is running at{' '}
                  <code>http://localhost:11434</code>
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={handleTestLocal}
                    className="px-4 py-2 bg-bg-tertiary border border-border-subtle rounded-lg text-sm hover:bg-bg-primary transition-colors flex items-center gap-2"
                  >
                    {localStatus === 'checking' && (
                      <div className="w-3 h-3 border-2 border-text-tertiary border-t-transparent rounded-full animate-spin" />
                    )}
                    Check Local Connection
                  </button>
                  {localStatus === 'found' && (
                    <span className="flex items-center gap-2 text-sm text-accent-teal font-bold">
                      <CheckCircle2 size={16} />
                      {localModel ? `Connected — ${localModel}` : 'Connected'}
                    </span>
                  )}
                  {localStatus === 'error' && (
                    <span className="flex items-center gap-2 text-sm text-red-400">
                      <AlertCircle size={16} /> Connection failed. Is Ollama
                      running?
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Continue */}
          <div className="flex justify-end pt-4 border-t border-border-subtle">
            <button
              onClick={handleContinue}
              disabled={saving || (needsCloudKey && !keyLooksValid && keyHasContent)}
              className="px-6 py-2 bg-white text-black font-bold rounded-lg hover:bg-gray-200 transition-colors disabled:opacity-40 flex items-center gap-2"
            >
              {saving ? (
                <>
                  <div className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
                  Saving...
                </>
              ) : (
                'Continue Setup'
              )}
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
