import { cloudCredentialEndpoint } from './cloudCredentialEndpoint';
export const DEFAULT_OLLAMA_ENDPOINT = 'http://localhost:11434';

/** Local Ollama is a no-key provider. Never send its prompts or probes over the network. */
export function localOllamaEndpoint(value?: string): string {
  const raw = value?.trim() || DEFAULT_OLLAMA_ENDPOINT;
  let endpoint: URL;
  try {
    endpoint = new URL(raw);
  } catch {
    throw new Error('Enter a local URL such as http://localhost:11434.');
  }
  if (!['http:', 'https:'].includes(endpoint.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname) ||
      endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
      endpoint.pathname !== '/') {
    throw new Error('Ollama requires a loopback URL with no path, credentials, or query, such as http://localhost:11434.');
  }
  return endpoint.origin;
}

export async function discoverOllamaModels(endpoint: string, signal?: AbortSignal): Promise<string[]> {
  const baseUrl = localOllamaEndpoint(endpoint);
  const deadline = AbortSignal.timeout(6000);
  const response = await fetch(baseUrl + '/api/tags', {
    credentials: 'omit',
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  });
  if (!response.ok) throw new Error('The local endpoint did not return a model list.');
  const data = await response.json();
  if (!Array.isArray(data?.models)) throw new Error('The local endpoint did not return a model list.');
  return [...new Set<string>(data.models.flatMap((entry: {name?: unknown; model?: unknown} | null) => {
    const name = typeof entry?.name === 'string' ? entry.name : entry?.model;
    return typeof name === 'string' && name.trim() ? [name.trim()] : [];
  }))];
}

export type OllamaAvailability = {
  kind: 'available' | 'unreachable' | 'not-installed' | 'invalid-endpoint';
  message: string;
};

export async function checkOllamaAvailability(
  endpoint: string,
  selectedModel: string,
  signal?: AbortSignal,
): Promise<OllamaAvailability> {
  let baseUrl: string;
  try { baseUrl = localOllamaEndpoint(endpoint); }
  catch {
    return { kind: 'invalid-endpoint', message: 'Ollama access point is invalid. Save a loopback URL in Manage Endpoints.' };
  }
  const model = selectedModel.trim().replace(/^local:/, '');
  try {
    const names = await discoverOllamaModels(baseUrl, signal);
    // Ollama interprets a model with no tag as :latest.
    const canonical = (name: string) => name.slice(name.lastIndexOf('/') + 1).includes(':') ? name : name + ':latest';
    if (model && names.some(name => canonical(name) === canonical(model))) {
      return { kind: 'available', message: `${model} is installed and Ollama is reachable. No inference was run.` };
    }
    return { kind: 'not-installed', message: `Ollama is reachable, but ${model || 'the selected model'} is not installed. Install it in Ollama or choose an installed model in Settings → AI Models.` };
  } catch {
    signal?.throwIfAborted();
    return { kind: 'unreachable', message: `Ollama is unavailable at ${baseUrl}. Start Ollama or check its access point in Settings → AI Models.` };
  }
}

export function providerAccessPoint(value: string, provider: string): string {
  if (provider === 'ollama') return localOllamaEndpoint(value);
  const raw = value.trim();
  if (!raw) return '';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Enter a valid access point URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Use an HTTP or HTTPS URL without embedded credentials, query, or fragment.');
  }
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('Use HTTPS for access points outside this computer.');
  }
  const normalized = url.origin + url.pathname.replace(/\/+$/, '');
  return ['openai','anthropic','google'].includes(provider) ? cloudCredentialEndpoint(provider, normalized) : normalized;
}
