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

const catalogMaxBytes = 1024 * 1024;
const catalogMaxEntries = 512;
export class OllamaCatalogError extends Error {}
const invalidCatalog = () => new OllamaCatalogError('The local endpoint returned an invalid model list.');
const catalogTooLarge = () => new OllamaCatalogError('The local model list exceeds the discovery limit (1 MiB or 512 entries).');

// Download one bounded UTF-8 JSON document. Content-Length can be missing or
// compressed: it is only an early rejection, never the actual safety boundary.
async function readCatalog(response: Response, signal: AbortSignal): Promise<unknown> {
  const body = response.body;
  if (!body) throw invalidCatalog();
  const reader = body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  let complete = false;
  try {
    signal.throwIfAborted();
    if (response.redirected || !response.ok) throw invalidCatalog();
    if (Number(response.headers.get('content-length')) > catalogMaxBytes) throw catalogTooLarge();
    let bytes = new Uint8Array(8192), size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) { complete = true; break; }
      const needed = size + value.byteLength;
      if (needed > catalogMaxBytes) throw catalogTooLarge();
      if (needed > bytes.length) {
        const next = new Uint8Array(Math.min(catalogMaxBytes, Math.max(needed, bytes.length * 2)));
        next.set(bytes.subarray(0, size)); bytes = next;
      }
      bytes.set(value, size); size = needed;
    }
    try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size))); }
    catch { throw invalidCatalog(); } // Native parser errors may include submitted response text.
  } finally {
    signal.removeEventListener('abort', cancel);
    if (!complete) cancel();
    reader.releaseLock();
  }
}

export async function discoverOllamaModels(endpoint: string, signal?: AbortSignal): Promise<string[]> {
  const baseUrl = localOllamaEndpoint(endpoint);
  const deadline = AbortSignal.timeout(6000);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  requestSignal.throwIfAborted();
  const response = await fetch(baseUrl + '/api/tags', {
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store', signal: requestSignal,
  });
  const data = await readCatalog(response, requestSignal) as { models?: unknown[] } | null;
  if (!Array.isArray(data?.models)) throw invalidCatalog();
  if (data.models.length > catalogMaxEntries) throw catalogTooLarge();
  const names = new Set<string>();
  for (const entry of data.models) {
    if (!entry || typeof entry !== 'object') continue;
    const { name, model } = entry as { name?: unknown; model?: unknown };
    const raw = typeof name === 'string' && name.trim() ? name : model;
    if (typeof raw !== 'string' || !raw.trim()) continue;
    if (raw.length > 256 || /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/.test(raw))
      throw invalidCatalog();
    names.add(raw.trim());
  }
  if (data.models.length && !names.size) throw invalidCatalog();
  return [...names];
}

export type OllamaAvailability = {
  kind: 'available' | 'unreachable' | 'not-installed' | 'invalid-endpoint' | 'invalid-response';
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
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof OllamaCatalogError) return { kind: 'invalid-response', message: error.message };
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
