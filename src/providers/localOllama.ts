import { cloudCredentialEndpoint } from './cloudCredentialEndpoint';
export const DEFAULT_OLLAMA_ENDPOINT = 'http://localhost:11434';

/** Restricts Manus's first-hop Ollama request to loopback. The endpoint
 * may route data elsewhere; this is not proof of on-device inference. */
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

export type OllamaEndpointChoice={ok:true;endpoint:string}|{ok:false;message:string};
/** Match the runtime's provider-scoped save rule. Never silently substitute
 * the default loopback for an unconfirmed old primary baseUrl. */
export function resolveOllamaEndpointChoice(bound:unknown,legacy:unknown,defaultEndpoint=DEFAULT_OLLAMA_ENDPOINT):OllamaEndpointChoice {
  if((bound!==undefined&&bound!==null&&typeof bound!=='string')||
      (legacy!==undefined&&legacy!==null&&typeof legacy!=='string')){
    return {ok:false,message:'The saved Ollama access point is invalid. Save a loopback URL in Manage Endpoints.'};
  }
  const scoped=typeof bound==='string'?bound.trim():'';
  if(!scoped&&legacy&&legacy!==defaultEndpoint)return {ok:false,message:'Confirm the access point for the selected Ollama provider in Settings → API Keys before checking or running a task.'};
  try{return {ok:true,endpoint:localOllamaEndpoint(scoped||defaultEndpoint)};}
  catch{return {ok:false,message:'Ollama access point is invalid. Save a loopback URL in Manage Endpoints.'};}
}

const invalidTag=/[\p{Cc}\p{Cf}\uD800-\uDFFF]/u;
export function selectedOllamaTag(value:unknown):string|undefined{
  if(typeof value!=='string'||value.length>256||invalidTag.test(value))return;
  const tag=value.trim().replace(/^local:/,'').trim();
  return tag&&!tag.startsWith('local:')?tag:undefined;
}
export const canonicalOllamaTag=(name:string)=>name.slice(name.lastIndexOf('/')+1).includes(':')?name:name+':latest';

export interface OllamaCatalog {
  tags:string[];
  remoteTags:string[];
}

/** One asynchronous probe belongs to one explicit check. New checks and
 * unmounts abort earlier ones; stale results are never published. */
export class OllamaProbeOwner {
  private request:AbortController|null=null;
  get busy(){return !!this.request&&!this.request.signal.aborted;}
  begin(){
    this.cancel();
    const request=new AbortController();this.request=request;return request;
  }
  current(request:AbortController){return this.request===request&&!request.signal.aborted;}
  finish(request:AbortController){if(this.request===request)this.request=null;}
  cancel(){this.request?.abort();this.request=null;}
}
export function ollamaCatalogMessage(catalog:OllamaCatalog):string{
  const listed=catalog.tags.length?`Found ${catalog.tags.length} model tag(s) at the selected Ollama endpoint.`:
    'Ollama responded, but no eligible model tags were listed. Pull a model and scan again.';
  const remote=catalog.remoteTags.length?` ${catalog.remoteTags.length} explicitly remote/cloud-backed tag(s) excluded.`:'';
  return listed+remote+' On-device inference was not verified.';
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

export async function discoverOllamaCatalog(endpoint: string, signal?: AbortSignal): Promise<OllamaCatalog> {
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
  const names=new Set<string>(),remote=new Set<string>();
  const declaredRemote=(value:unknown)=>value!==undefined&&value!==null&&(typeof value!=='string'||value.length>0);
  for(const entry of data.models){
    if(!entry||typeof entry!=='object')continue;
    const {name,model,remote_model,remote_host}=entry as {name?:unknown;model?:unknown;remote_model?:unknown;remote_host?:unknown};
    const raw=typeof name==='string'&&name.trim()?name:model;
    if(typeof raw!=='string'||!raw.trim())continue;
    if(raw.length>256||invalidTag.test(raw))throw invalidCatalog();
    const tag=raw.trim();
    names.add(tag);
    // An explicit proxy marker is enough to reject this local-picker
    // entry. Never contact or display the reported remote host.
    if(declaredRemote(remote_model)||declaredRemote(remote_host)||
       /(?::cloud|-cloud)$/i.test(tag))remote.add(canonicalOllamaTag(tag));
  }
  if(data.models.length&&!names.size)throw invalidCatalog();
  const tags=[...names];
  return {tags:tags.filter(tag=>!remote.has(canonicalOllamaTag(tag))),remoteTags:tags.filter(tag=>remote.has(canonicalOllamaTag(tag)))};
}
export async function discoverOllamaModels(endpoint:string,signal?:AbortSignal):Promise<string[]>{
  return (await discoverOllamaCatalog(endpoint,signal)).tags;
}

export type OllamaAvailability = {
  kind: 'available' | 'unreachable' | 'not-installed' | 'invalid-endpoint' | 'invalid-response' | 'invalid-model' | 'remote-tag';
  message: string;
};

/** A manual list refresh and a selected-model check use the same catalog
 * interpretation. Never preserve an older green check after a newer scan. */
export function availabilityFromCatalog(catalog:OllamaCatalog,selectedModel:string):OllamaAvailability {
  const model=selectedOllamaTag(selectedModel);
  if(!model)return {kind:'invalid-model',message:'Select a valid Ollama model tag in Settings → AI Models. No provider was contacted.'};
  const matches=(name:string)=>canonicalOllamaTag(name)===canonicalOllamaTag(model);
  if(catalog.remoteTags.some(matches))return {kind:'remote-tag',message:`The selected Ollama model tag ${model} is explicitly remote/cloud-backed. Choose another model tag. No inference was run.`};
  if(catalog.tags.some(matches))return {kind:'available',message:`Ollama is reachable and lists model tag ${model}. No inference was run; on-device execution was not verified.`};
  return {kind:'not-installed',message:`Ollama is reachable, but model tag ${model} is not listed. Pull the model or choose a listed tag in Settings → AI Models.`};
}
export function availabilityFromCatalogFailure(baseUrl:string,error:unknown):OllamaAvailability {
  if(error instanceof OllamaCatalogError)return {kind:'invalid-response',message:error.message};
  return {kind:'unreachable',message:`Ollama is unavailable at ${baseUrl}. Start Ollama or check its access point in Settings → AI Models.`};
}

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
  const model=selectedOllamaTag(selectedModel);
  if(!model)return {kind:'invalid-model',message:'Select a valid Ollama model tag in Settings → AI Models. No provider was contacted.'};
  try {
    const catalog=await discoverOllamaCatalog(baseUrl,signal);
    return availabilityFromCatalog(catalog,model);
  } catch (error) {
    signal?.throwIfAborted();
    return availabilityFromCatalogFailure(baseUrl,error);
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
