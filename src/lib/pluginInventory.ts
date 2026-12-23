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

export async function readPluginManifest(file: File): Promise<ManifestMetadata> {
  if (!/\.json$/i.test(file.name)) throw new Error('Choose a .json manifest file, not a plugin or folder.');
  if (file.size <= 0 || file.size > MAX_MANIFEST_BYTES) throw new Error('Choose a nonempty JSON file no larger than 64 KiB.');
  let value: unknown;
  try {
    const data = await file.arrayBuffer();
    if (data.byteLength > MAX_MANIFEST_BYTES) throw new Error();
    value = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(data));
  } catch { throw new Error('The file could not be read as UTF-8 JSON.'); }
  return metadata(value);
}

export function loadInventory(storage: Storage): ManifestMetadata[] {
  const raw = storage.getItem(PLUGIN_INVENTORY_KEY);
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

export function saveManifest(storage: Storage, candidate: ManifestMetadata): ManifestMetadata[] {
  const entry = metadata(candidate);
  const entries = loadInventory(storage);
  if (entries.some(x => sameManifest(x, entry))) throw new Error('This name and version are already saved. Remove the old entry first to replace it.');
  if (entries.length >= MAX_SAVED) throw new Error('Inventory is full (50 entries). Remove an entry first.');
  const next = [...entries, entry];
  storage.setItem(PLUGIN_INVENTORY_KEY, JSON.stringify({ version: 1, entries: next }));
  return next;
}

export function forgetManifest(storage: Storage, entry: ManifestMetadata): ManifestMetadata[] {
  const entries = loadInventory(storage);
  const next = entries.filter(x => !sameManifest(x, entry));
  if (next.length === entries.length) throw new Error('The entry is no longer saved.');
  if (next.length) storage.setItem(PLUGIN_INVENTORY_KEY, JSON.stringify({version: 1, entries: next}));
  else storage.removeItem(PLUGIN_INVENTORY_KEY);
  return next;
}
