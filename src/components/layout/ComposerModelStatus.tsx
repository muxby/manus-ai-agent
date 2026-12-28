import {useAgentStore} from '../../store/useAgentStore';
import {useCredentialActivityStore,useSettingsStore} from '../../store/useSettingsStore';
import {providerRegistry} from '../../providers/ProviderRegistry';
import {DEFAULT_OLLAMA_ENDPOINT} from '../../providers/localOllama';
import {isRuntimeProvider} from '../../providers/runtimeProviders';
import {composerDrafts,type ComposerDraftScope} from '../../lib/composerDrafts';
import {composerModelPreference} from '../../lib/composerModelPreference';

// Passive local preference only. Do not fetch a catalog, load credentials,
// choose a provider, change the draft, or enqueue a task from this surface.
export function ComposerModelStatus({scope}:{scope:ComposerDraftScope}) {
  const {modelConfig,providerAccessPoints,apiKeys}=useSettingsStore();
  const activities=useCredentialActivityStore(state=>state.byProvider);
  const provider=isRuntimeProvider(modelConfig?.provider)?modelConfig.provider:undefined;
  const summary=composerModelPreference(modelConfig,providerAccessPoints.ollama,
    providerRegistry.getProvider('ollama')?.baseUrl??DEFAULT_OLLAMA_ENDPOINT,
    provider?apiKeys[provider]:undefined,provider?!!activities.get(provider)?.pending:false);

  return <div role="group" aria-label="Composer model preference"
    className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-border-subtle bg-bg-secondary/50 px-2.5 py-1.5 text-xs">
    <div className="min-w-0 flex-1 basis-[13rem]">
      <p className="break-words font-medium text-text-secondary">{summary.title}</p>
      <p className="text-[11px] text-text-tertiary">{summary.detail}</p>
    </div>
    <button type="button" disabled={!composerDrafts.isCurrent(scope)}
      className="shrink-0 rounded border border-border-subtle px-2 py-1 font-semibold text-accent-purple hover:bg-hover-overlay disabled:opacity-50"
      onClick={event=>{
        if(event.nativeEvent.isTrusted&&event.currentTarget.isConnected&&!document.hidden&&composerDrafts.isCurrent(scope))
          useAgentStore.getState().openModelSettings(scope);
      }}>Configure AI models</button>
  </div>;
}
