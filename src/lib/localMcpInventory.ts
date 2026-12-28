// Local descriptive settings only. These functions never discover or call a
// server, start a process, or save command/credential fields.
import { localMCPEndpoint, storedLocalMCPEndpoint } from '../agent-core/mcp/MCPClient';

export const LOCAL_MCP_STORAGE_KEY = 'manus-local-mcp-v1';
export const MAX_LOCAL_MCP_ENDPOINTS = 8;
export const MAX_LOCAL_MCP_STORAGE_BYTES = 16 * 1024;
export type SavedServer = Readonly<{ name: string; endpoint: string }>;
export type LocalMcpInventory = Readonly<{ raw: string | null; entries: readonly SavedServer[] }>;

const unreadable = 'Saved MCP endpoints could not be read. Existing storage was not changed.';
const unavailable = 'Local MCP settings storage is unavailable. Existing settings were not changed.';
const conflict = 'Saved MCP endpoints changed. Review the latest list before trying again.';

function validateMetadata(name: unknown, endpoint: unknown, legacy: boolean): SavedServer {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 60 ||
      /[\u0000-\u001f\u007f-\u009f\u061c\u200e-\u200f\u2028-\u202e\u2066-\u2069]/u.test(name)) {
    throw Error('Enter a server label of 1–60 characters without control characters.');
  }
  if (typeof endpoint !== 'string') throw Error('Enter a local MCP endpoint.');
  const address = legacy ? storedLocalMCPEndpoint(endpoint) : localMCPEndpoint(endpoint);
  // URL normalization can expand non-ASCII path characters. Do not save an
  // address that would fail the same 512-character validator when reopened.
  if (address.length > 512) throw Error('The normalized local MCP endpoint is too long.');
  return Object.freeze({ name: name.trim(), endpoint: address });
}

export function validateLocalMcpMetadata(name: unknown, endpoint: unknown): SavedServer {
  return validateMetadata(name,endpoint,false);
}

function validateList(value: unknown, retained?: readonly SavedServer[]): readonly SavedServer[] {
  if (!Array.isArray(value) || value.length > MAX_LOCAL_MCP_ENDPOINTS) throw Error(unreadable);
  const seen = new Set<string>();
  const entries: SavedServer[] = [];
  for (const row of value) {
    if (!row || typeof row !== 'object' || Array.isArray(row) ||
        Object.keys(row).length !== 2 || !Object.hasOwn(row, 'name') || !Object.hasOwn(row, 'endpoint')) throw Error(unreadable);
    // Keep previously saved legacy metadata visible and removable, but do
    // not allow a new discovery target via permissive URL normalization.
    const name = row.name, endpoint = row.endpoint;
    const entry = validateMetadata(name,endpoint,true);
    if (retained && !retained.some(prior=>prior.endpoint===entry.endpoint && prior.name===entry.name)) {
      validateLocalMcpMetadata(name,endpoint);
    }
    if (seen.has(entry.endpoint)) throw Error(unreadable);
    seen.add(entry.endpoint);
    entries.push(entry);
  }
  return Object.freeze(entries);
}

function withinLimit(raw: string): boolean {
  return raw.length <= MAX_LOCAL_MCP_STORAGE_BYTES && new TextEncoder().encode(raw).byteLength <= MAX_LOCAL_MCP_STORAGE_BYTES;
}

/** Keep the existing v1 array format. Never silently truncate, deduplicate,
 * drop unsupported rows or substitute an empty list for unreadable settings.
 */
export function loadLocalMcpInventory(storage: Pick<Storage, 'getItem'>): LocalMcpInventory {
  let raw: string | null;
  try { raw = storage.getItem(LOCAL_MCP_STORAGE_KEY); }
  catch { throw Error(unavailable); }
  if (raw === null) return Object.freeze({ raw, entries: Object.freeze([]) });
  try {
    if (!withinLimit(raw)) throw Error(unreadable);
    return Object.freeze({ raw, entries: validateList(JSON.parse(raw)) });
  } catch {
    // No invalid endpoint, label, argument or raw storage is printed.
    throw Error(unreadable);
  }
}

/** Optimistic synchronous check, not a cross-window atomic transaction.
 * Recheck current valid storage immediately before writing the exact bounded
 * next list that the user selected. Never overwrite unreadable storage.
 */
export function saveLocalMcpInventory(
  storage: Pick<Storage, 'getItem' | 'setItem'>, observed: LocalMcpInventory, entries: readonly SavedServer[],
  stillReviewed?:()=>boolean,
): LocalMcpInventory {
  const requireReview=()=>{
    if(stillReviewed&&stillReviewed()!==true)throw Error('The endpoint transfer review changed. No settings were saved.');
  };
  requireReview();
  const current = loadLocalMcpInventory(storage);
  if (current.raw !== observed.raw) throw Error(conflict);
  const next = validateList(entries,current.entries);
  const raw = JSON.stringify(next);
  if (!withinLimit(raw)) throw Error('MCP settings exceed the local storage limit.');
  // A reviewed transfer may retire during a host storage accessor. Resolve
  // its setter before the final raw-value read, then recheck the exact live
  // review immediately before the one write. Ordinary Add/Remove is unchanged.
  const reviewedWrite=stillReviewed?storage.setItem:undefined;
  if (loadLocalMcpInventory(storage).raw !== observed.raw) throw Error(conflict);
  requireReview();
  try {
    if(stillReviewed)Reflect.apply(reviewedWrite!,storage,[LOCAL_MCP_STORAGE_KEY,raw]);
    else storage.setItem(LOCAL_MCP_STORAGE_KEY, raw);
  }
  catch { throw Error('Could not save MCP settings. No changes were saved.'); }
  return Object.freeze({ raw, entries: next });
}
