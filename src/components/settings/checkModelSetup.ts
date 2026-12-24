import { resolveCloudCredentialEndpoint } from '../../providers/cloudCredentialEndpoint';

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
