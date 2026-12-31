/** Local discovery and isolated, explicitly user-approved manual MCP requests.
 * Streamable HTTP lifecycle: https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle
 * Transport: https://modelcontextprotocol.io/specification/2025-11-25/basic/transports
 */
import {parseUnambiguousLocalJson} from '../../lib/unambiguousLocalJson';
import {manualManifest,manualMCPEndpoint,stillSameManualContract,type ManualManifest,type ManualProposal} from './ManualToolContract';

const versions = ['2025-11-25', '2025-06-18', '2025-03-26'];
const maxBytes = 64 * 1024;
const maxToolsShown = 40;
const maxSchemaBytes = 8 * 1024;
const maxSchemaDepth = 16;
const maxSchemaValues = 2048;
const localHosts = ['127.0.0.1', 'localhost', '[::1]'];

export type MCPSchemaPreview = { json: string } | { unavailable: 'size' | 'invalid' };
export interface MCPToolPreview {
  name: string;
  description?: string;
  inputSchema: MCPSchemaPreview;
  outputSchema?: MCPSchemaPreview;
  manual?: ManualManifest;
}
export interface MCPDiscovery {
  serverName: string;
  protocolVersion: string;
  tools: MCPToolPreview[];
  hasMoreTools: boolean;
  advertisesTools: boolean;
}
type ObjectValue = Record<string, unknown>;
export type MCPManualResult = Readonly<{resultJson:string; isError:boolean}>;
const consumedManualProposals = new WeakSet<ManualProposal>();
// A summary may only reference a result actually returned by the existing
// approved manual call. Do not infer its content from the escaped display.
const unambiguousJsonResults = new WeakSet<ObjectValue>();
// A selected normal-agent task requires an authentic, bounded, unambiguous
// initialize AND tools/list wire envelope. Keep the stricter evidence private:
// the legacy manual metadata/inspection/call behavior does not change.
const unambiguousMetadataResults = new WeakSet<ObjectValue>();
const selectedManifestReceipts = new WeakSet<ManualManifest>();
export function hasSelectedLocalMcpManifest(manifest:ManualManifest):boolean {
  return selectedManifestReceipts.has(manifest);
}
const textResultReceipts = new WeakMap<MCPManualResult,Readonly<{manifest:ManualManifest;text:string}>>();
const unsafePlainText=/[\x00-\x08\x0b-\x1f\x7f-\x9f\p{Cf}\u2028\u2029\uD800-\uDFFF]/u;

function summaryText(result:ObjectValue):string|undefined {
  if(!unambiguousJsonResults.has(result)||!Object.hasOwn(result,'content')||Object.keys(result).some(k=>!['content','isError'].includes(k))||
      (result.isError!==undefined&&result.isError!==false)||!Array.isArray(result.content)||result.content.length!==1)return;
  const block=object(result.content[0]);
  if(!block||Object.keys(block).length!==2||!Object.hasOwn(block,'type')||!Object.hasOwn(block,'text')||
      block.type!=='text'||typeof block.text!=='string'||!block.text.trim()||block.text.length>2048||
      new TextEncoder().encode(block.text).length>2048||unsafePlainText.test(block.text))return;
  return block.text;
}
/** Exact module-issued result + manifest only, no arbitrary text import.
 * Eligibility is intentionally narrower than the existing manual display. */
export function readEligibleManualMcpText(manifest:ManualManifest,result:MCPManualResult):string|undefined {
  const receipt=textResultReceipts.get(result);
  return receipt?.manifest===manifest?receipt.text:undefined;
}

function manualResult(result:ObjectValue,manifest:ManualManifest):MCPManualResult {
  if (!Array.isArray(result.content) || (result.isError!==undefined && typeof result.isError!=='boolean')) {
    throw Error('The server did not return a valid MCP tool result.');
  }
  const pending=[{value:result as unknown,depth:0}];
  let count=0;
  while(pending.length) {
    const {value,depth}=pending.pop()!;
    if(depth>16 || ++count>2048)throw Error('Tool result is too large or deeply nested.');
    if(typeof value==='number' && !Number.isFinite(value))throw Error('Invalid number in tool result.');
    if(value && typeof value==='object') {
      const children=Array.isArray(value)?value:Object.values(value);
      if(count+pending.length+children.length>2048)throw Error('Tool result is too large or deeply nested.');
      for(const child of children)pending.push({value:child,depth:depth+1});
    }
  }
  const resultJson=JSON.stringify(result,null,2).replace(/[\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/gu,
    c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  if(new TextEncoder().encode(resultJson).length>16*1024)throw Error('Tool result exceeded the 16 KiB display limit.');
  const receipt=Object.freeze({resultJson,isError:result.isError===true});
  const text=summaryText(result);
  if(text!==undefined)textResultReceipts.set(receipt,Object.freeze({manifest,text}));
  return receipt;
}

function object(value: unknown): ObjectValue | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as ObjectValue : undefined;
}

// Keep untrusted formatting characters from reversing or disguising nearby labels.
function visibleText(value: string): string {
  return value.replace(/[\x00-\x08\x0b-\x0c\x0e-\x1f\x7f-\x9f\u061c\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g,
    char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
}

function schemaPreview(value: unknown): MCPSchemaPreview {
  if (object(value)?.type !== 'object') return { unavailable:'invalid' };
  const pending = [{ value, depth:0 }];
  let count = 0;
  // Bound recursion and the cost of pretty-printing before serializing received data.
  while (pending.length) {
    const item = pending.pop()!;
    if (item.depth > maxSchemaDepth) return { unavailable:'size' };
    if (++count > maxSchemaValues) return { unavailable:'size' };
    if (typeof item.value === 'number' && !Number.isFinite(item.value)) return { unavailable:'invalid' };
    if (item.value && typeof item.value === 'object') {
      const children: unknown[] = Array.isArray(item.value) ? item.value : Object.values(item.value);
      if (count + pending.length + children.length > maxSchemaValues) return { unavailable:'size' };
      for (const child of children) pending.push({ value:child, depth:item.depth + 1 });
    }
  }
  // This is never compiled/evaluated, including any $ref or media URL in the schema.
  const json = visibleText(JSON.stringify(value, null, 2));
  return new TextEncoder().encode(json).length > maxSchemaBytes ? { unavailable:'size' } : { json };
}

/** Retain historic saved metadata for inspection/removal only. Never use
 * this permissive URL normalizer as a transport destination. */
export function storedLocalMCPEndpoint(value: string): string {
  const raw = value.trim();
  let url: URL;
  try {
    if (!raw || raw.length > 512 || /[\x00-\x20\x7f]/.test(raw)) throw Error();
    url = new URL(raw);
  } catch {
    throw Error('Enter a loopback HTTP URL such as http://127.0.0.1:8765/mcp.');
  }
  if (url.protocol !== 'http:' || !localHosts.includes(url.hostname) ||
      url.username || url.password || raw.includes('?') || raw.includes('#')) {
    throw Error('Only loopback HTTP is supported. Do not include credentials, a query, or a fragment.');
  }
  return url.href;
}

/** The actual discovery recipient must already be an exact IP literal. No
 * hostname lookup, noncanonical IP/port/path, query, auth or redirect. */
export function localMCPEndpoint(value: string): string {
  try { return manualMCPEndpoint(value.trim()); }
  catch { throw Error('Only loopback HTTP is supported: use literal 127.0.0.1 or [::1], port 1024–65535, and an explicit clean path such as /mcp.'); }
}

async function rpcBody(response: Response, id: number, exactEndpoint?:string): Promise<ObjectValue> {
  const contentType = response.headers.get('content-type')?.split(';', 1)[0].toLowerCase().trim();
  const streaming = contentType === 'text/event-stream';
  if (contentType !== 'application/json' && !streaming) {
    void response.body?.cancel().catch(() => {});
    throw Error('Expected a Streamable HTTP JSON or SSE response.');
  }
  if (Number(response.headers.get('content-length')) > maxBytes) {
    void response.body?.cancel().catch(() => {});
    throw Error('MCP response exceeded 64 KiB.');
  }
  const reader = response.body?.getReader();
  if (!reader) throw Error('MCP returned an empty response.');
  const decoder = new TextDecoder('utf-8', {fatal:true});
  let size = 0;
  let content = '';
  const dataLines: string[] = [];
  let offset = 0;
  const parse = (raw: string): ObjectValue => {
    let value: unknown;
    try { value = JSON.parse(raw); }
    catch { throw Error('MCP returned invalid JSON.'); }
    const message = object(value);
    if (!message || message.jsonrpc !== '2.0' || message.id !== id) {
      throw Error('MCP returned an invalid JSON-RPC response.');
    }
    if ('error' in message) throw Error('The MCP server rejected the discovery request.');
    const result = object(message.result);
    if (!result) throw Error('The MCP response did not contain a valid result.');
    // For a selected-task metadata receipt, accept the matching JSON-RPC
    // response (including the actual matched SSE event) only if its envelope
    // and nested keys are unambiguous and came from the exact local endpoint.
    // Other SSE events are never a contract. A legacy manual discovery may
    // still show its parsed metadata when this narrower receipt is absent.
    if((id===1||id===2)&&response.status===200&&!response.redirected&&response.url===exactEndpoint&&
        Object.keys(message).length===3&&Object.keys(message).every(k=>['jsonrpc','id','result'].includes(k))){
      try{
        parseUnambiguousLocalJson(raw,()=>Error('Metadata is not eligible for a selected task.'));
        unambiguousMetadataResults.add(result);
      }catch{/* preserve the existing manual behavior */}
    }
    // Manual display semantics do not change. The new optional summary
    // receipt is granted only for an unambiguous, closed, single JSON-RPC
    // response for the actual call. An SSE or legacy/ambiguous result
    // stays inspectable, but is never eligible for transmission to AI.
    if(id===3&&!streaming&&response.status===200&&!response.redirected&&response.url===exactEndpoint&&
        Object.keys(message).length===3&&
        Object.keys(message).every(k=>['jsonrpc','id','result'].includes(k))){
      try{
        parseUnambiguousLocalJson(raw,()=>Error('Result is not eligible for AI summary.'));
        unambiguousJsonResults.add(result);
      }catch{/* leave existing manual result behavior unchanged */}
    }
    return result;
  };
  try {
    while (true) {
      const read = await reader.read();
      if (read.done) break;
      size += read.value.byteLength;
      if (size > maxBytes) throw Error('MCP response exceeded 64 KiB.');
      content += decoder.decode(read.value, {stream:true});
      if (streaming) {
        // Handle CRLF, LF and CR (including separators split across chunks).
        // Never answer a server-initiated request or open a continuous GET stream.
        while (offset < content.length) {
          const newline = content.slice(offset).search(/[\r\n]/);
          if (newline < 0) break;
          const end = offset + newline;
          if (content[end] === '\r' && end + 1 === content.length) break;
          const line = content.slice(offset,end);
          offset = end + (content[end] === '\r' && content[end + 1] === '\n' ? 2 : 1);
          if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
          if (line || !dataLines.length) continue;
          const raw = dataLines.splice(0).join('\n');
          // MCP 2025-11-25 recommends an empty SSE priming event. It is not
          // a JSON-RPC message and must not fail the one-shot discovery.
          if (!raw) continue;
          let value: unknown;
          try { value = JSON.parse(raw); } catch { throw Error('MCP returned invalid JSON in an SSE event.'); }
          if (object(value)?.id === id) return parse(raw);
        }
        content = content.slice(offset);
        offset = 0;
      }
    }
    content += decoder.decode();
    if (streaming) throw Error('The MCP event stream ended before the discovery response.');
    return parse(content);
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export async function discoverLocalMCP(value: string, signal?: AbortSignal, stillSelected?: () => boolean): Promise<MCPDiscovery> {
  const result=await exchangeLocalMCP(value,signal,undefined,stillSelected);
  if(!('tools' in result))throw Error('Invalid discovery result.');
  return result;
}

/** Manual Settings approval path. Each validated proposal is single-use,
 * and execution re-negotiates the exact contract in the actual call session.
 * The authority-owning UI supplies its live selection/owner guard. */
export async function executeManualMCP(proposal:ManualProposal,signal?:AbortSignal,stillSelected?:()=>boolean):Promise<MCPManualResult> {
  return executeMcpProposal(proposal,signal,stillSelected,false);
}

/** Only the explicitly approved selected task uses this stricter transport.
 * A copied/constructed manifest is not a real discovery receipt. Same
 * single-use proposal ledger and transport, with no extra network methods. */
export async function executeSelectedLocalMCP(proposal:ManualProposal,signal:AbortSignal,stillSelected:()=>boolean):Promise<MCPManualResult> {
  if(!proposal||!hasSelectedLocalMcpManifest(proposal.manifest)||typeof stillSelected!=='function'||!signal)
    throw Error('Discover an unambiguous local MCP contract before selecting this task.');
  return executeMcpProposal(proposal,signal,stillSelected,true);
}

async function executeMcpProposal(proposal:ManualProposal,signal:AbortSignal|undefined,stillSelected:(()=>boolean)|undefined,strictSelected:boolean):Promise<MCPManualResult> {
  if(!proposal || !stillSameManualContract(proposal,proposal.manifest) || consumedManualProposals.has(proposal)) {
    throw Error('This proposal is not current or was already used. Prepare and approve a new preview.');
  }
  consumedManualProposals.add(proposal);
  const endpoint=manualMCPEndpoint(proposal.manifest.endpoint);
  const result=await exchangeLocalMCP(endpoint,signal,proposal,stillSelected,strictSelected);
  if(!('resultJson' in result))throw Error('The manual tool did not run.');
  return result;
}

async function exchangeLocalMCP(value:string,signal?:AbortSignal,proposal?:ManualProposal,stillSelected?:()=>boolean,strictSelected=false):Promise<MCPDiscovery|MCPManualResult> {
  const endpoint = proposal ? manualMCPEndpoint(value) : localMCPEndpoint(value);
  const deadline = AbortSignal.timeout(8000);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let version = '';
  let session: string | undefined;
  let dispatched = false;
  function verifySelection() {
    if (!stillSelected) return;
    let valid=false;
    try { valid=stillSelected()===true; } catch { /* no longer verified */ }
    if (!valid) throw Error(proposal
      ? 'The selected MCP endpoint or call owner changed. Nothing was called. Prepare and approve a new preview.'
      : 'Saved MCP endpoints changed. Review the latest list before discovering again.');
  }
  async function post(method: 'initialize' | 'notifications/initialized' | 'tools/list' | 'tools/call', body: ObjectValue) {
    const headers = new Headers({Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json'});
    if (version) headers.set('MCP-Protocol-Version', version);
    if (session) headers.set('MCP-Session-Id', session);
    let response: Response;
    // A same-view storage update has no storage event. Recheck the explicit
    // selected discovery/call owner before every network request, including
    // the post-consent exact contract check and the actual tool dispatch.
    verifySelection();
    try {
      requestSignal.throwIfAborted();
      if(method==='tools/call')dispatched=true;
      response = await fetch(endpoint, {
        method: 'POST', body: JSON.stringify({jsonrpc:'2.0', method, ...body}),
        headers, signal:requestSignal, credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
      });
    } catch {
      signal?.throwIfAborted();
      if (deadline.aborted) throw Error('The local MCP discovery timed out.');
      throw Error('Could not reach the local MCP endpoint. Check the server, path, and allowed app origin. Redirects are blocked.');
    }
    if (response.status === 401 || response.status === 403) {
      void response.body?.cancel().catch(() => {});
      throw Error('The server denied discovery. Authenticated MCP is not supported; check its local Origin policy.');
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw Error(`The local MCP endpoint returned HTTP ${response.status}. It must support Streamable HTTP.`);
    }
    return response;
  }

  try {
    const result = await runDiscovery();
    verifySelection();
    // A retired/aborted call cannot publish a result. The dispatched catch
    // below preserves the existing uncertain-outcome/no-retry disclosure.
    if(proposal)requestSignal.throwIfAborted();
    return result;
  } catch (error) {
    if(dispatched)throw Error('No confirmed tool result. The server may already have run the call; no retry was sent.');
    signal?.throwIfAborted();
    if (deadline.aborted) throw Error('The local MCP discovery timed out.');
    throw error;
  }

  async function runDiscovery(): Promise<MCPDiscovery|MCPManualResult> {
    const initialize = await post('initialize', {id:1, params:{
      protocolVersion:versions[0], capabilities:{}, clientInfo:{name:'Manus discovery', version:'0.1.0'},
    }});
    const initial = await rpcBody(initialize, 1, endpoint);
    const strictInit=unambiguousMetadataResults.has(initial);
    if(strictSelected&&!strictInit)throw Error('The selected MCP initialization contract is ambiguous or unverified. Nothing was called.');
    if (typeof initial.protocolVersion !== 'string' || !versions.includes(initial.protocolVersion)) {
      throw Error('The server negotiated an unsupported MCP version.');
    }
    version = initial.protocolVersion;
    const valueSession = initialize.headers.get('MCP-Session-Id');
    if (valueSession !== null) {
      if (!/^[\x21-\x7e]{1,256}$/.test(valueSession)) throw Error('The server returned an invalid MCP session ID.');
      session = valueSession;
    }
    const info = object(initial.serverInfo);
    const capabilities = object(initial.capabilities);
    if (!capabilities || typeof info?.name !== 'string' || !info.name.trim() || typeof info.version !== 'string') {
      throw Error('MCP initialization did not include valid server information and capabilities.');
    }
    const ready = await post('notifications/initialized', {});
    void ready.body?.cancel().catch(() => {});
    if (ready.status !== 202) throw Error('The server did not accept the MCP initialized notification.');
    const adverts = object(capabilities.tools);
    const common = {serverName: visibleText(info.name.trim().slice(0, 80)), protocolVersion: version};
    if (!adverts) {
      if(proposal)throw Error('The selected MCP tool is no longer advertised. Nothing was called.');
      return {...common, tools:[], hasMoreTools:false, advertisesTools:false};
    }
    const list = await rpcBody(await post('tools/list', {id:2, params:{}}), 2, endpoint);
    const strictMetadata=strictInit&&unambiguousMetadataResults.has(list);
    if(strictSelected&&!strictMetadata)throw Error('The selected MCP tools contract is ambiguous or unverified. Nothing was called.');
    if (!Array.isArray(list.tools)) throw Error('The server did not return an MCP tools list.');
    if(proposal) {
      let current:ManualManifest;
      try {current=manualManifest(endpoint,version,info,list,proposal.manifest.toolName);}
      catch {throw Error('The selected MCP contract changed or is no longer supported. Nothing was called.');}
      if(!stillSameManualContract(proposal,current))throw Error('The selected MCP contract changed. Nothing was called.');
      requestSignal.throwIfAborted();
      return manualResult(await rpcBody(await post('tools/call',{id:3,params:proposal.params}),3,endpoint),proposal.manifest);
    }
    const tools = list.tools.slice(0,maxToolsShown).map(value => {
      const tool = object(value);
      if (typeof tool?.name !== 'string' || !tool.name.trim() || tool.name.length > 128 ||
          !object(tool.inputSchema) || object(tool.inputSchema)?.type !== 'object') {
        throw Error('The server returned invalid MCP tool metadata.');
      }
      let manual:ManualManifest | undefined;
      try {
        manual=manualManifest(endpoint,version,info,list,tool.name);
        if(strictMetadata)selectedManifestReceipts.add(manual);
      }catch { /* unsupported, inspect only */ }
      return {
        ...(manual ? {manual}:{}),
        name:visibleText(tool.name),
        description:typeof tool.description === 'string' ? visibleText(tool.description.slice(0, 240)) : undefined,
        inputSchema:schemaPreview(tool.inputSchema),
        outputSchema:tool.outputSchema === undefined ? undefined : schemaPreview(tool.outputSchema),
      };
    });
    return {...common, tools, advertisesTools:true,
      hasMoreTools:list.tools.length > maxToolsShown || typeof list.nextCursor === 'string'};
  }
}
