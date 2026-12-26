import { resolveCloudCredentialEndpoint } from '../../providers/cloudCredentialEndpoint';
import type { CredentialActivity, KeyPresence } from '../../store/useSettingsStore';

// The model menu is a saved preference, not a capability or service probe.
export function modelChoiceNotice(provider:string):string|undefined {
  return provider==='ollama'?undefined:'Model choice only. The default agent uses text chat and its own approved tool flow, not provider-native vision or function calling. Context limits, provider availability, and account/model access have not been verified.';
}

export interface ModelSetupEndpoint {
  bound?:unknown;
  legacy?:unknown;
  defaultEndpoint?:string;
}
export interface ModelSetupResult {
  ready: boolean;
  message: string;
}

/**
 * Check local settings only. Never treat a readable credential as proof that
 * the provider accepts it, or that the selected model is installed/available.
 * The dependency returns presence only, not the credential.
 */
export async function checkModelSetup(
  provider: string,
  model: string,
  hasSavedKey: (provider: string) => Promise<boolean>,
  endpoint:ModelSetupEndpoint={},
): Promise<ModelSetupResult> {
  if (!model.trim()) {
    return { ready: false, message: 'Select a model first.' };
  }
  if (provider === 'ollama') {
    return { ready: true, message: 'An Ollama model is selected. No Manus API key is required. Server availability and model installation were not checked; on-device inference is unverified.' };
  }
  if (!['openai', 'anthropic', 'google'].includes(provider)) {
    return { ready: false, message: 'Select a supported provider.' };
  }
  try {
    resolveCloudCredentialEndpoint(provider,endpoint.bound,endpoint.legacy,endpoint.defaultEndpoint);
  } catch (error) {
    return {ready:false,message:(error instanceof Error?error.message:'The selected provider access point is invalid.')+' No provider or keychain was contacted.'};
  }
  try {
    if (await hasSavedKey(provider)) {
      return { ready: true, message: 'A saved API key was found. The key, connection, and model access have not been tested.' };
    }
    return { ready: false, message: 'No readable API key was found for this provider. Check API Keys in Settings.' };
  } catch {
    return { ready: false, message: 'Could not check local credential storage. The provider was not contacted.' };
  }
}

/** A local configuration check is a receipt for the exact provider's
 * in-memory presence observation and mutation state. Never reuse a green
 * receipt after a save, delete, or status refresh (including failures). */
export type ModelSetupScope = Readonly<{
  presence:KeyPresence|undefined;
  activity:CredentialActivity|undefined;
}>;
export function sameModelSetupScope(a:ModelSetupScope,b:ModelSetupScope):boolean {
  return a.presence===b.presence && a.activity===b.activity;
}

type CheckTicket = Readonly<{scope:ModelSetupScope}>;
export class ModelSetupCheckOwner {
  private ticket?:CheckTicket;
  begin(scope:ModelSetupScope,live:ModelSetupScope):CheckTicket|undefined {
    if(!sameModelSetupScope(scope,live)||live.activity?.pending||
        (this.ticket&&sameModelSetupScope(this.ticket.scope,live)))return;
    return this.ticket={scope};
  }
  owns(ticket:CheckTicket,live:ModelSetupScope):boolean {
    return this.ticket===ticket && !live.activity?.pending && sameModelSetupScope(ticket.scope,live);
  }
  finish(ticket:CheckTicket){if(this.ticket===ticket)this.ticket=undefined;}
  cancel(){this.ticket=undefined;}
}
