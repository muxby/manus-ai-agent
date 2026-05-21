

import React, { useState, useEffect } from 'react';
import { SettingsSection, SettingRow, useSettingsFilter } from './SharedUI';
import {
  KeyRound,
  ExternalLink,
  Save,
  Eye,
  EyeOff,
  Trash2,
  CheckCircle2,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { useSettingsStore } from '../../store/useSettingsStore';

interface KeyConfig {
  provider: 'anthropic' | 'openai' | 'google';
  label: string;
  vaultKey: string;
  url: string;
}

const KEY_CONFIGS: KeyConfig[] = [
  {
    provider: 'anthropic',
    label: 'Anthropic',
    vaultKey: 'ANTHROPIC_API_KEY',
    url: 'https://console.anthropic.com/settings/keys',
  },
  {
    provider: 'openai',
    label: 'OpenAI',
    vaultKey: 'OPENAI_API_KEY',
    url: 'https://platform.openai.com/api-keys',
  },
  {
    provider: 'google',
    label: 'Google GenAI',
    vaultKey: 'GEMINI_API_KEY',
    url: 'https://aistudio.google.com/app/apikey',
  },
];

export const APIKeysSettings: React.FC<{ searchQuery: string }> = ({
  searchQuery,
}) => {
  const items = KEY_CONFIGS.map((k) => ({
    id: k.provider,
    text: `${k.label} API Key secret token vault`,
  }));

  const matches = useSettingsFilter(items, searchQuery);
  const isVisible = matches.size > 0;

  return (
    <SettingsSection title="API Keys" isVisible={isVisible}>
      <div className="bg-accent-purple/10 border border-accent-purple/20 p-4 rounded-xl flex items-start gap-3 mb-4">
        <KeyRound className="text-accent-purple mt-0.5 shrink-0" size={18} />
        <div className="text-sm text-text-secondary leading-relaxed">
          <strong className="text-text-primary block mb-1">
            Secure OS keychain storage
          </strong>
          API keys are stored in your operating system&apos;s native keychain
          (via Vault). They are never written to disk or exposed in logs.
        </div>
      </div>

      {KEY_CONFIGS.map((cfg) => (
        <APIKeyRow
          key={cfg.provider}
          config={cfg}
          isMatch={matches.has(cfg.provider)}
          searchQuery={searchQuery}
        />
      ))}
    </SettingsSection>
  );
};

const APIKeyRow: React.FC<{
  config: KeyConfig;
  isMatch: boolean;
  searchQuery: string;
}> = ({ config, isMatch, searchQuery }) => {
  const { apiKeys, setApiKey, deleteApiKey } = useSettingsStore();

  const presence = apiKeys[config.provider];
  const isSaved = !!presence?.saved;

  const [inputVal, setInputVal] = useState('');
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleSave = async () => {
    if (!inputVal.trim()) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      await setApiKey(config.provider, inputVal.trim());
      setStatusMsg('Saved to keychain.');
      setInputVal('');
    } catch (e: any) {
      setStatusMsg(`Save failed: ${e.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    setStatusMsg(null);
    try {
      await deleteApiKey(config.provider);
      setStatusMsg('Key deleted from keychain.');
    } catch (e: any) {
      setStatusMsg(`Delete failed: ${e.message}`);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <SettingRow
      title={`${config.label} API Key`}
      description={`Env: ${config.vaultKey}`}
      isMatch={isMatch}
      searchQuery={searchQuery}
    >
      <div className="flex flex-col gap-2 w-full">
        {/* Status badge */}
        <div className="flex items-center gap-2 min-h-[20px]">
          {isSaved && (
            <span className="flex items-center gap-1 text-[11px] text-accent-teal font-medium">
              <CheckCircle2 size={12} />
              Key saved
            </span>
          )}
          {!isSaved && (
            <span className="text-[11px] text-text-tertiary">
              Not configured
            </span>
          )}
        </div>

        {/* Input */}
        <div className="relative group">
          <input
            type={show ? 'text' : 'password'}
            placeholder={
              isSaved
                ? '••••••••••••••••••••••••••••••'
                : 'sk-... (paste your key here)'
            }
            value={inputVal}
            onChange={(e) => setInputVal(e.target.value)}
            className="w-full bg-bg-tertiary border border-border-subtle focus:border-accent-purple/40 outline-none rounded-lg py-1.5 pl-3 pr-8 text-sm text-text-primary transition-all font-mono placeholder:text-text-tertiary"
          />
          <button
            tabIndex={-1}
            onClick={() => setShow(!show)}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-text-tertiary hover:text-text-primary p-0.5"
          >
            {show ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>

        {/* Status message */}
        {statusMsg && (
          <div className={`text-xs flex items-center gap-1 ${
            statusMsg.startsWith('Save') || statusMsg.startsWith('Key deleted')
              ? 'text-accent-teal'
              : 'text-red-400'
          }`}>
            {statusMsg.startsWith('Save') || statusMsg.startsWith('Key deleted') ? (
              <CheckCircle2 size={12} />
            ) : (
              <AlertCircle size={12} />
            )}
            {statusMsg}
          </div>
        )}

        {/* Action buttons */}
        <div className="flex items-center gap-2">
          <button
            onClick={handleSave}
            disabled={!inputVal.trim() || saving}
            className="flex-1 flex items-center justify-center gap-1.5 bg-text-primary hover:bg-text-secondary text-bg-primary font-semibold py-1.5 px-3 rounded text-xs transition-colors disabled:opacity-30"
          >
            {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
            Save
          </button>

          {isSaved && (
            <button
              onClick={handleDelete}
              disabled={deleting}
              className="p-1.5 hover:bg-red-500/10 text-red-500 rounded transition-colors border border-transparent hover:border-red-500/20 disabled:opacity-30"
              title="Delete Key"
            >
              {deleting ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Trash2 size={14} />
              )}
            </button>
          )}

          <a
            href={config.url}
            target="_blank"
            rel="noreferrer"
            className="p-1.5 hover:bg-bg-tertiary text-text-tertiary hover:text-text-primary rounded transition-colors"
            title="Get API Key"
          >
            <ExternalLink size={14} />
          </a>
        </div>
      </div>
    </SettingRow>
  );
};
