// A local library of inert diagrams, not executable workflows or schedules.
import { decodeDraft, prepareDraft, serializeDraft, type WorkflowGraph } from './workflowDraft';

export const WORKFLOW_PRESETS_KEY = 'manus-workflow-presets-v1';
export const MAX_WORKFLOW_PRESETS = 8;
export const MAX_PRESET_NAME = 60;
export const MAX_PRESET_LIBRARY_BYTES = 512 * 1024;
export type WorkflowPreset = Readonly<{ name: string; diagram: string }>;
export type PresetInventory = Readonly<{ raw: string | null; entries: readonly WorkflowPreset[] }>;

const unreadable = 'Saved workflow presets could not be read. Existing storage was not changed.';
const unsupported = 'Saved workflow presets use a different version. Use a compatible app; existing storage was not changed.';
const changed = 'Saved presets changed. Review the latest list before trying again.';
const unavailable = 'Local workflow preset storage is unavailable. Existing storage was not changed.';
const isRecord = (value: unknown): value is Record<string,unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const exact = (value: Record<string,unknown>, fields: readonly string[]) =>
  Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value,field));
const withinLimit = (raw: string) => raw.length <= MAX_PRESET_LIBRARY_BYTES &&
  new TextEncoder().encode(raw).byteLength <= MAX_PRESET_LIBRARY_BYTES;
const identity = (name: string) => name.normalize('NFC').toLowerCase();

export function validatePresetName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > MAX_PRESET_NAME ||
      /[\u0000-\u001f\u007f-\u009f\u061c\u200e-\u200f\u2028-\u202e\u2066-\u2069]/u.test(value)) {
    throw Error(`Enter a preset name of 1–${MAX_PRESET_NAME} characters without control characters.`);
  }
  return value.trim();
}

function decodeLibrary(raw: string | null): PresetInventory {
  if (raw === null) return Object.freeze({raw,entries:Object.freeze([])});
  if (!withinLimit(raw)) throw Error(unreadable);
  let value: unknown;
  try { value=JSON.parse(raw); } catch { throw Error(unreadable); }
  if (isRecord(value) && typeof value.version==='number' && Number.isSafeInteger(value.version) &&
      value.version>=0 && value.version!==1) throw Error(unsupported);
  if (!isRecord(value) || !exact(value,['version','entries']) || value.version!==1 ||
      !Array.isArray(value.entries) || value.entries.length>MAX_WORKFLOW_PRESETS) throw Error(unreadable);
  const entries: WorkflowPreset[]=[];
  const names=new Set<string>();
  for(const row of value.entries){
    if(!isRecord(row)||!exact(row,['name','diagram'])||typeof row.diagram!=='string')throw Error(unreadable);
    let name:string;
    try{name=validatePresetName(row.name);}catch{throw Error(unreadable);}
    if(names.has(identity(name)))throw Error(unreadable);
    const decoded=decodeDraft(row.diagram);
    if(!('graph' in decoded))throw Error(decoded.incompatibleVersion?unsupported:unreadable);
    names.add(identity(name));
    // Canonical validated diagram only; no runtime input, output, grants,
    // tasks, paths, callbacks or imported fields appear in the library.
    entries.push(Object.freeze({name,diagram:serializeDraft(decoded.graph)}));
  }
  return Object.freeze({raw,entries:Object.freeze(entries)});
}

export function loadPresetInventory(storage: Pick<Storage,'getItem'>): PresetInventory {
  let raw:string|null;
  try{raw=storage.getItem(WORKFLOW_PRESETS_KEY);}catch{throw Error(unavailable);}
  return decodeLibrary(raw);
}

function recheck(storage: Pick<Storage,'getItem'>, observed: PresetInventory): PresetInventory {
  const current=loadPresetInventory(storage);
  if(current.raw!==observed.raw)throw Error(changed);
  return current;
}

function writeInventory(storage: Pick<Storage,'getItem'|'setItem'>, observedRaw: string|null, entries: readonly WorkflowPreset[]): PresetInventory {
  const raw=JSON.stringify({version:1,entries});
  if(!withinLimit(raw))throw Error('The preset library would exceed 512 KiB. Remove an existing preset or use a smaller diagram.');
  const validated=decodeLibrary(raw);
  // The bounded parse/serialization above can take time; compare the exact
  // observed value once more immediately before the synchronous write.
  let latest:string|null;
  try{latest=storage.getItem(WORKFLOW_PRESETS_KEY);}catch{throw Error(unavailable);}
  if(latest!==observedRaw)throw Error(changed);
  try{storage.setItem(WORKFLOW_PRESETS_KEY,raw);}catch{throw Error('Could not save workflow presets. No changes were saved.');}
  return validated;
}

/** Explicit Save copy: no overwrite of duplicate identifiers or newer data.
 * The optimistic synchronous recheck is not a cross-window atomic transaction.
 */
export function saveWorkflowPreset(
  storage: Pick<Storage,'getItem'|'setItem'>, observed: PresetInventory, nameInput: unknown, graph: WorkflowGraph,
): PresetInventory {
  const name=validatePresetName(nameInput);
  const prepared=prepareDraft(graph);
  if(!('json' in prepared))throw Error(prepared.message);
  const current=recheck(storage,observed);
  if(current.entries.some(entry=>identity(entry.name)===identity(name)))throw Error('A preset with this name already exists. Choose a different name.');
  if(current.entries.length>=MAX_WORKFLOW_PRESETS)throw Error(`Save at most ${MAX_WORKFLOW_PRESETS} presets. Remove an existing preset first.`);
  return writeInventory(storage,current.raw,[...current.entries,{name,diagram:prepared.json}]);
}

/** Explicit Load decodes a fresh graph after rechecking the exact observed
 * library. It does not save it as the current draft or start a run.
 */
export function openWorkflowPreset(storage: Pick<Storage,'getItem'>, observed: PresetInventory, name: string): WorkflowGraph {
  const current=recheck(storage,observed);
  const entry=current.entries.find(item=>item.name===name);
  if(!entry)throw Error('The selected preset is no longer available. Choose it again.');
  const decoded=decodeDraft(entry.diagram);
  if(!('graph' in decoded))throw Error(unreadable);
  return decoded.graph;
}

/** Explicit removal of one selected local metadata record. Never clear an
 * unreadable library or overwrite a valid replacement from another view.
 */
export function removeWorkflowPreset(
  storage: Pick<Storage,'getItem'|'setItem'>, observed: PresetInventory, name: string,
): PresetInventory {
  const current=recheck(storage,observed);
  if(!current.entries.some(item=>item.name===name))throw Error('The selected preset is no longer available. Choose it again.');
  return writeInventory(storage,current.raw,current.entries.filter(item=>item.name!==name));
}
