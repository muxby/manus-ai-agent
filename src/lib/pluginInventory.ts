// This is a descriptive inventory, not a plugin loader. No file paths, URLs,
// entry points, grants or runtime handles are retained.
export interface ManifestMetadata { name: string; version: string; description: string }
export const PLUGIN_INVENTORY_KEY = 'manus.plugin-manifest-inventory.v1';
export const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_SAVED = 50;
const MAX_STORED_CHARS = 128 * 1024;

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function field(v: Record<string, unknown>, key: keyof ManifestMetadata, max: number): string {
  if (!Object.prototype.hasOwnProperty.call(v, key) || typeof v[key] !== 'string')
    throw new Error('Missing or invalid ' + key + '.');
  const s = (v[key] as string).trim();
  if (!s || s.length > max || /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/u.test(s))
    throw new Error('Use a single line of plain text for ' + key + ' (up to ' + max + ' characters).');
  return s;
}

function metadata(value: unknown): ManifestMetadata {
  if (!object(value)) throw new Error('The manifest must be one JSON object.');
  const name = field(value, 'name', 96), version = field(value, 'version', 64);
  const description = field(value, 'description', 512);
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(version) ||
      version.split('+')[0].split('-').slice(1).join('-').split('.').some(id => /^0\d+$/.test(id)))
    throw new Error('Use a semantic version such as 1.2.0 or 1.2.0-beta.1.');
  return { name, version, description };
}

export function sameManifest(a: ManifestMetadata, b: ManifestMetadata): boolean {
  return a.name.normalize('NFC').toLowerCase() === b.name.normalize('NFC').toLowerCase() && a.version === b.version;
}

export async function readPluginManifest(file: File, signal?:AbortSignal): Promise<ManifestMetadata> {
  signal?.throwIfAborted();
  const name=file.name;
  signal?.throwIfAborted();
  if (!/\.json$/i.test(name)) throw new Error('Choose a .json manifest file, not a plugin or folder.');
  const size=file.size;
  signal?.throwIfAborted();
  if (size <= 0 || size > MAX_MANIFEST_BYTES) throw new Error('Choose a nonempty JSON file no larger than 64 KiB.');
  let value: unknown, data:ArrayBuffer|undefined;
  try {
    const read=file.arrayBuffer;
    // Reentrant metadata/reader getters must not start a retired file read.
    signal?.throwIfAborted();
    data=await read.call(file);
    signal?.throwIfAborted();
    if (data.byteLength > MAX_MANIFEST_BYTES) throw new Error();
    value = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(data));
    signal?.throwIfAborted();
  } catch { signal?.throwIfAborted(); throw new Error('The file could not be read as UTF-8 JSON.'); }
  finally {
    // A cancelled result is not decoded or retained. This clears only the
    // mutable returned buffer best-effort, not the original file or host.
    if(signal?.aborted&&data instanceof ArrayBuffer){try{new Uint8Array(data).fill(0);}catch{/* detached */}}
  }
  signal?.throwIfAborted();
  return metadata(value);
}

export function loadInventory(storage: Storage): ManifestMetadata[] {
  return decodeStoredInventory(storage.getItem(PLUGIN_INVENTORY_KEY));
}

function decodeStoredInventory(raw: string | null): ManifestMetadata[] {
  if (raw === null) return [];
  try {
    if (raw.length > MAX_STORED_CHARS) throw new Error();
    const data: unknown = JSON.parse(raw);
    if (!object(data) || data.version !== 1 || !Array.isArray(data.entries) || data.entries.length > MAX_SAVED) throw new Error();
    const entries: ManifestMetadata[] = [];
    for (const item of data.entries) {
      const entry = metadata(item);
      if (entries.some(x => sameManifest(x, entry))) throw new Error();
      entries.push(entry);
    }
    return entries;
  } catch { throw new Error('Saved inventory could not be read. Existing storage was not changed.'); }
}

export class ManifestReviewExpiredError extends Error {
  constructor(){super('The selected manifest review changed. Choose it again. No metadata was saved.');}
}

export function saveManifest(storage: Storage, candidate: ManifestMetadata, stillCurrent?:()=>boolean): ManifestMetadata[] {
  const entry = metadata(candidate);
  const entries = loadInventory(storage);
  if (entries.some(x => sameManifest(x, entry))) throw new Error('This name and version are already saved. Remove the old entry first to replace it.');
  if (entries.length >= MAX_SAVED) throw new Error('Inventory is full (50 entries). Remove an entry first.');
  const next = [...entries, entry];
  if(stillCurrent){
    // Preserve the ordinary metadata operation. The explicit manifest-preview
    // caller additionally checks its exact review after the raw inventory
    // read, validation/serialization and bound storage write getter.
    const payload=JSON.stringify({version:1,entries:next}),write=storage.setItem;
    let current=false;try{current=stillCurrent();}catch{/* fail closed */}
    if(!current)throw new ManifestReviewExpiredError();
    Reflect.apply(write,storage,[PLUGIN_INVENTORY_KEY,payload]);
  }else storage.setItem(PLUGIN_INVENTORY_KEY, JSON.stringify({ version: 1, entries: next }));
  return next;
}

function sameStoredMetadata(a: ManifestMetadata, b: ManifestMetadata): boolean {
  return a.name === b.name && a.version === b.version && a.description === b.description;
}

// Optimistic comparison with the entry the user actually saw. A stale edit
// must not overwrite a newer record created in another window.
export function updateManifest(storage: Storage, original: ManifestMetadata, candidate: ManifestMetadata): ManifestMetadata[] {
  const expected = metadata(original), entry = metadata(candidate);
  const entries = loadInventory(storage);
  const index = entries.findIndex(x => sameManifest(x, expected));
  if (index < 0 || !sameStoredMetadata(entries[index], expected)) {
    throw new Error('Saved metadata changed or was removed. Cancel edit and reopen the latest entry.');
  }
  if (entries.some((x,i) => i !== index && sameManifest(x, entry))) {
    throw new Error('This name and version are already saved. Choose a different name or version.');
  }
  const next = entries.map((x,i) => i === index ? entry : x);
  // Neither the original manifest nor any executable plugin is touched.
  storage.setItem(PLUGIN_INVENTORY_KEY, JSON.stringify({version:1, entries:next}));
  return next;
}

export function forgetManifest(storage: Storage, original: ManifestMetadata): ManifestMetadata[] {
  const expected = metadata(original);
  const entries = loadInventory(storage);
  const index = entries.findIndex(x => sameManifest(x, expected));
  if (index < 0 || !sameStoredMetadata(entries[index], expected)) {
    throw new Error('Saved metadata changed or was removed. Review the latest entry before removing it.');
  }
  const next = entries.filter((_,i) => i !== index);
  if (next.length) storage.setItem(PLUGIN_INVENTORY_KEY, JSON.stringify({version: 1, entries: next}));
  else storage.removeItem(PLUGIN_INVENTORY_KEY);
  return next;
}

// Inventory transfer is a separate, deliberately inert format. It cannot be
// used to install executables, interpret entry points or links, or assign grants.
export const MAX_INVENTORY_TRANSFER_BYTES = 128 * 1024;
const INVENTORY_FORMAT = 'manus-plugin-inventory';
export type InventoryImportPlan = Readonly<{
  additions: readonly Readonly<ManifestMetadata>[];
  identical: readonly Readonly<ManifestMetadata>[];
}>;
const importPlans = new WeakMap<InventoryImportPlan, {
  storage: Storage; raw: string | null; next: readonly Readonly<ManifestMetadata>[];
}>();

function hasExactFields(value: unknown, names: readonly string[]): value is Record<string, unknown> {
  return object(value) && Object.keys(value).length === names.length &&
    names.every(name => Object.prototype.hasOwnProperty.call(value,name));
}
function encodeInventoryTransfer(entries: readonly ManifestMetadata[]): string {
  const raw = JSON.stringify({format: INVENTORY_FORMAT, version: 1, entries}, null, 2);
  if (new TextEncoder().encode(raw).length > MAX_INVENTORY_TRANSFER_BYTES)
    throw new Error('Inventory JSON exceeds 128 KiB.');
  return raw;
}
export function exportInventoryTransfer(storage: Storage): string {
  // loadInventory projects only validated, already-visible metadata. Never
  // serialize raw storage, its other keys, the original manifest or handles.
  return encodeInventoryTransfer(loadInventory(storage));
}

async function readInventoryTransfer(file: File): Promise<ManifestMetadata[]> {
  if (!/\.json$/i.test(file.name)) throw new Error('Choose a .json inventory backup, not a plugin or folder.');
  if (file.size <= 0 || file.size > MAX_INVENTORY_TRANSFER_BYTES)
    throw new Error('Choose a nonempty inventory JSON file no larger than 128 KiB.');
  let value: unknown;
  try {
    const data = await file.arrayBuffer();
    if (data.byteLength <= 0 || data.byteLength > MAX_INVENTORY_TRANSFER_BYTES) throw new Error();
    value = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));
  } catch { throw new Error('The inventory file could not be read as bounded UTF-8 JSON.'); }
  if (!hasExactFields(value,['format','version','entries']) || value.format !== INVENTORY_FORMAT ||
      value.version !== 1 || !Array.isArray(value.entries) || value.entries.length > MAX_SAVED)
    throw new Error('Choose a version 1 Manus plugin inventory backup with up to 50 entries.');
  const entries: ManifestMetadata[] = [];
  for (const item of value.entries) {
    if (!hasExactFields(item,['name','version','description']))
      throw new Error('Inventory entries may contain only name, version and description.');
    const entry = metadata(item);
    if (entries.some(x=>sameManifest(x,entry))) throw new Error('Inventory backup contains duplicate name/version entries.');
    entries.push(entry);
  }
  return entries;
}

export async function prepareInventoryImport(storage: Storage, file: File): Promise<InventoryImportPlan> {
  const incoming = await readInventoryTransfer(file);
  // Snapshot the exact storage string after reading, not before an asynchronous
  // file read. A stale preview must never overwrite records from another view.
  const raw = storage.getItem(PLUGIN_INVENTORY_KEY), current = decodeStoredInventory(raw);
  const additions: ManifestMetadata[] = [], identical: ManifestMetadata[] = [];
  for (const item of incoming) {
    const saved = current.find(x=>sameManifest(x,item));
    if (!saved) additions.push(item);
    else if (sameStoredMetadata(saved,item)) identical.push(item);
    else throw new Error('A name/version conflicts with saved metadata. Nothing was imported.');
  }
  if (current.length + additions.length > MAX_SAVED)
    throw new Error('Inventory merge would exceed 50 entries. Nothing was imported.');
  const freeze = (items: ManifestMetadata[]) => Object.freeze(items.map(item=>Object.freeze({...item})));
  const plan: InventoryImportPlan = Object.freeze({additions:freeze(additions),identical:freeze(identical)});
  importPlans.set(plan,{storage,raw,next:freeze([...current,...additions])});
  return plan;
}

export function discardInventoryImport(plan: InventoryImportPlan): void {
  importPlans.delete(plan);
}

export function commitInventoryImport(storage: Storage, plan: InventoryImportPlan): ManifestMetadata[] {
  const staged = importPlans.get(plan);
  // One explicit confirmation for one preview. Consume it before any write,
  // including a failed write or stale storage check; retry requires re-preview.
  importPlans.delete(plan);
  if (!staged || staged.storage !== storage)
    throw new Error('Inventory preview expired. Choose the backup again.');
  if (storage.getItem(PLUGIN_INVENTORY_KEY) !== staged.raw)
    throw new Error('Saved inventory changed since preview. Choose the backup again.');
  if (!plan.additions.length) throw new Error('No new metadata to import.');
  const entries = staged.next.map(item=>({...item}));
  // One bounded synchronous write, no replacement of conflicting identities.
  storage.setItem(PLUGIN_INVENTORY_KEY,JSON.stringify({version:1,entries}));
  return entries;
}
