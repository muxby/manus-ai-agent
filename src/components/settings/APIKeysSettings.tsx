import React, { useEffect, useRef, useState } from 'react';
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
import { canUseDesktopVault } from '../../secrets/SecretManager';
import { providerAccessPoint } from '../../providers/localOllama';
import { accessPointDraft } from './accessPointDraft';

interface KeyConfig {
  provider: string;
  label: string;
  vaultKey: string;
  url: string;
  defaultAccessPoint: string;
  noKey?: boolean;
}

const KEY_CONFIGS: KeyConfig[] = [
  {
    provider: 'anthropic',
    label: 'Anthropic',
    vaultKey: 'ANTHROPIC_API_KEY',
    url: 'https://console.anthropic.com/settings/keys',
    defaultAccessPoint: 'https://api.anthropic.com',
  },
  {
    provider: 'openai',
    label: 'OpenAI',
    vaultKey: 'OPENAI_API_KEY',
    url: 'https://platform.openai.com/api-keys',
    defaultAccessPoint: 'https://api.openai.com/v1',
  },
  {
    provider: 'google',
    label: 'Google GenAI',
    vaultKey: 'GEMINI_API_KEY',
    url: 'https://aistudio.google.com/app/apikey',
    defaultAccessPoint: 'https://generativelanguage.googleapis.com',
  },
  {
    provider: 'ollama',
    label: 'Ollama Local',
    vaultKey: 'OLLAMA_API_KEY',
    url: 'https://ollama.com/download',
    defaultAccessPoint: 'http://localhost:11434',
    noKey: true,
  },
];

export const APIKeysSettings: React.FC<{ searchQuery: string }> = ({
  searchQuery,
}) => {
  const items = KEY_CONFIGS.map((config) => ({
    id: config.provider,
    text: `${config.label} API Key access point endpoint secret token vault base url`,
  }));

  const matches = useSettingsFilter(items, searchQuery);
  const isVisible = matches.size > 0;
  const loadApiKeys = useSettingsStore(s => s.loadApiKeys);
  useEffect(() => { if (isVisible) void loadApiKeys(); }, [isVisible, loadApiKeys]);

  return (
    <SettingsSection title="API Keys & Access Points" isVisible={isVisible}>
      <div className="bg-accent-purple/10 border border-accent-purple/20 p-4 rounded-xl flex items-start gap-3 mb-4">
        <KeyRound className="text-accent-purple mt-0.5 shrink-0" size={18} />
        <div className="text-sm text-text-secondary leading-relaxed">
          <strong className="text-text-primary block mb-1">
            Provider access is controlled here
          </strong>
          Set an access point for each supported provider. Cloud keys can only be saved in the installed app’s OS keychain.
          Saved cloud keys can only be used at the official provider access point, not a custom proxy. Local Ollama does not use an API key.
        </div>
      </div>

      {KEY_CONFIGS.map((config) => (
        <APIKeyRow
          key={config.provider}
          config={config}
          isMatch={matches.has(config.provider)}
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
  const {
    apiKeys,
    providerAccessPoints,
    modelConfig,
    setApiKey,
    deleteApiKey,
    setProviderAccessPoint,
  } = useSettingsStore();

  const vaultSupported = canUseDesktopVault();
  const presence = apiKeys[config.provider];
  const isSaved = !!presence?.saved;

  const source=accessPointDraft(config.provider,config.defaultAccessPoint,providerAccessPoints[config.provider],modelConfig.provider,modelConfig.baseUrl);
  const [inputVal, setInputVal] = useState('');
  const [accessPointVal, setAccessPointVal] = useState(source.value);
  const endpointRef = useRef<HTMLInputElement>(null);
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    // Another provider saving its independently owned endpoint must not
    // discard a draft in this row. Only a changed effective source rebinds it.
    setAccessPointVal(source.value);
  }, [source.value,source.kind]);
  const busy=saving||deleting;
  const emptyAddress=!accessPointVal.trim();

  const editEndpoint = (event: React.FormEvent<HTMLInputElement>) => {
    setAccessPointVal(event.currentTarget.value);
    setStatusMsg(null);
  };

  const handleSave = async () => {
    // Preserve the reviewed, nonblank draft requirement. Native accessibility
    // text entry may dispatch input before React change handling, so read the
    // actual field without substituting a stale or implicit default endpoint.
    const draft = endpointRef.current?.value ?? accessPointVal;
    if (busy || !draft.trim()) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const accessPoint = providerAccessPoint(draft, config.provider);
      const key = config.noKey ? '' : inputVal.trim();
      if (key) await setApiKey(config.provider, key);
      setProviderAccessPoint(config.provider, accessPoint);
      setAccessPointVal(accessPoint);
      setStatusMsg(config.noKey ? `Saved access point: ${accessPoint}` : key ? 'Saved key and access point.' : 'Saved access point.');
      setInputVal('');
      setShow(false);
    } catch (error: any) {
      setStatusMsg(`Save failed: ${error.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    setStatusMsg(null);
    try {
      await deleteApiKey(config.provider);
      setInputVal('');
      setShow(false);
      setStatusMsg('Key deleted from keychain.');
    } catch (error: any) {
      setStatusMsg(`Delete failed: ${error.message}`);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <SettingRow
      title={`${config.label} Access`}
      description={config.noKey ? 'Only a running Ollama server on this computer. No API key is used.' : `Credential: ${config.vaultKey}`}
      isMatch={isMatch}
      searchQuery={searchQuery}
    >
      <div className="flex flex-col gap-2 w-full">
        <div className="flex items-center gap-2 min-h-[20px]">
          {!config.noKey && isSaved && (
            <span className="flex items-center gap-1 text-[11px] text-accent-teal font-medium">
              <CheckCircle2 size={12} />
              Key saved
            </span>
          )}
          {(config.noKey || !isSaved) && (
            <span className="text-[11px] text-text-tertiary">
              {config.noKey ? 'No key required' : !vaultSupported ? 'Key storage unavailable here; use the installed app and OS keychain.' : presence?.unavailable ? 'Could not check the OS keychain. Unlock it or check access.' : !presence ? 'Checking keychain…' : 'Key not configured'}
            </span>
          )}
        </div>

        <div className="space-y-1">
          <label htmlFor={`provider-endpoint-${config.provider}`} className="text-[11px] font-semibold uppercase tracking-wider text-text-tertiary">
            API Access Point
          </label>
          <input
            type="text"
            id={`provider-endpoint-${config.provider}`}
            aria-label={`${config.label} API access point`}
            autoComplete="off"
            spellCheck={false}
            placeholder={config.defaultAccessPoint}
            ref={endpointRef}
            value={accessPointVal}
            aria-describedby={`provider-endpoint-disclosure-${config.provider}`}
            disabled={busy}
            onInput={editEndpoint}
            onChange={editEndpoint}
            className="w-full bg-bg-tertiary border border-border-subtle focus:border-accent-purple/40 outline-none rounded-lg py-1.5 px-3 text-sm text-text-primary transition-all font-mono placeholder:text-text-tertiary"
          />
          <div id={`provider-endpoint-disclosure-${config.provider}`} className="space-y-1">
            {source.notice&&<p className={`text-xs ${source.kind==='invalid'||source.kind==='legacy-confirm'?'text-amber-300':'text-text-tertiary'}`}>{source.notice}</p>}
            {emptyAddress&&<p className="text-xs text-text-tertiary">Enter a valid access point before saving.</p>}
          </div>
          {accessPointVal!==config.defaultAccessPoint&&<button type="button" aria-label={`Use default ${config.label} access point`} disabled={busy}
            onClick={()=>{setAccessPointVal(config.defaultAccessPoint);setStatusMsg(null);}}
            className="text-xs font-medium text-accent-purple hover:underline disabled:opacity-40">Use default (review and Save)</button>}
        </div>

        {!config.noKey && <div className="relative group">
          <input
            type={show ? 'text' : 'password'}
            aria-label={`${config.label} API key`}
            disabled={!vaultSupported||busy}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            placeholder={isSaved ? 'Key already saved; paste a new key to replace it' : 'Paste your API key here'}
            value={inputVal}
            onChange={(event) => {setInputVal(event.target.value);setStatusMsg(null);if (!event.target.value) setShow(false);}}
            className="w-full bg-bg-tertiary border border-border-subtle focus:border-accent-purple/40 outline-none rounded-lg py-1.5 pl-3 pr-8 text-sm text-text-primary transition-all font-mono placeholder:text-text-tertiary"
          />
          <button
            disabled={!vaultSupported || !inputVal || busy}
            aria-label={`${show ? 'Hide' : 'Show'} entered ${config.label} key`}
            aria-pressed={show}
            onClick={() => setShow(!show)}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-text-tertiary hover:text-text-primary p-0.5"
            type="button"
          >
            {show ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>}

        {statusMsg && (
          <div role="status" className={`text-xs flex items-center gap-1 ${
            statusMsg.startsWith('Saved') || statusMsg.startsWith('Key deleted')
              ? 'text-accent-teal'
              : 'text-red-400'
          }`}>
            {statusMsg.startsWith('Saved') || statusMsg.startsWith('Key deleted') ? (
              <CheckCircle2 size={12} />
            ) : (
              <AlertCircle size={12} />
            )}
            {statusMsg}
          </div>
        )}

        <div className="flex items-center gap-2">
          <button
            onClick={handleSave}
            disabled={busy||emptyAddress}
            aria-label={config.noKey ? `Save ${config.label} access point` : `Save ${config.label} access`}
            className="flex-1 flex items-center justify-center gap-1.5 bg-text-primary hover:bg-text-secondary text-bg-primary font-semibold py-1.5 px-3 rounded text-xs transition-colors disabled:opacity-30"
            type="button"
          >
            {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
            Save
          </button>

          {isSaved && (
            <button
              onClick={handleDelete}
              disabled={saving || deleting}
              className="p-1.5 hover:bg-red-500/10 text-red-500 rounded transition-colors border border-transparent hover:border-red-500/20 disabled:opacity-30"
              title="Delete Key"
              type="button"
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
            title="Open provider access page"
          >
            <ExternalLink size={14} />
          </a>
        </div>
      </div>
    </SettingRow>
  );
};
