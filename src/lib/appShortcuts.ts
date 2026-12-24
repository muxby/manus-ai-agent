import { useSyncExternalStore } from 'react';

export const SHORTCUTS = {
  'command-palette': { name: 'Command palette', key: 'k' },
  'new-session': { name: 'New blank session', key: 'n' },
  settings: { name: 'Open settings', key: ',' },
  'toggle-theme': { name: 'Toggle light/dark theme', key: 't' },
} as const;
export type ShortcutId = keyof typeof SHORTCUTS;
const ids = Object.keys(SHORTCUTS) as ShortcutId[];
export const ALTERNATES = ['1','2','3','4','5','6','7','8'] as const;
type Binding = 'default' | typeof ALTERNATES[number];
export type Bindings = Record<ShortcutId, Binding>;
const defaults: Bindings = { 'command-palette':'default', 'new-session':'default', settings:'default', 'toggle-theme':'default' };
const KEY = 'manus.in-app-shortcuts.v1', changed = 'manus:shortcuts-changed';

export function parseBindings(raw: string): Bindings {
  const bindings = {...defaults}, used = new Set<string>();
  try {
    if (raw.length > 1024) return bindings;
    const value = JSON.parse(raw); if (!value || typeof value !== 'object' || Array.isArray(value)) return bindings;
    for (const id of ids) {
      const slot = value[id];
      if ((ALTERNATES as readonly string[]).includes(slot) && !used.has(slot)) { bindings[id] = slot; used.add(slot); }
    }
  } catch { /* damaged or obsolete preferences must not disable built-in defaults */ }
  return bindings;
}
function snapshot() { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } }
function subscribe(f: () => void) {
  const storage = (e: StorageEvent) => { if (e.key === KEY || e.key === null) f(); };
  window.addEventListener('storage', storage); window.addEventListener(changed, f);
  return () => {window.removeEventListener('storage', storage); window.removeEventListener(changed, f);};
}
export function useShortcutBindings() { return parseBindings(useSyncExternalStore(subscribe,snapshot,()=>'')); }
export function setShortcutBinding(id: ShortcutId, value: string) {
  if (value !== 'default' && !(ALTERNATES as readonly string[]).includes(value)) throw new Error('Unknown shortcut.');
  const bindings=parseBindings(snapshot());
  if (value !== 'default' && ids.some(other => other !== id && bindings[other] === value)) throw new Error('That shortcut is already assigned.');
  bindings[id]=value as Binding;
  try { localStorage.setItem(KEY,JSON.stringify(bindings)); } catch { throw new Error('Shortcut could not be saved on this device.'); }
  window.dispatchEvent(new Event(changed));
}
export function shortcutLabel(id: ShortcutId, value: Binding) {
  const mac=typeof navigator!=='undefined' && /Mac|iPhone|iPad/i.test(navigator.platform);
  return value === 'default' ? (mac?'⌘':'Ctrl')+'+'+SHORTCUTS[id].key.toUpperCase() : (mac?'Option':'Alt')+'+Shift+'+value;
}
export function actionForKey(e: Pick<KeyboardEvent,'key'|'code'|'ctrlKey'|'metaKey'|'shiftKey'|'altKey'|'repeat'|'isComposing'|'defaultPrevented'>,
  bindings: Bindings): ShortcutId | null {
  if (e.defaultPrevented || e.isComposing || e.repeat) return null;
  for (const id of ids) {
    if (bindings[id] === 'default') {
      if (e.ctrlKey !== e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase()===SHORTCUTS[id].key) return id;
    } else if (e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey && e.code==='Digit'+bindings[id]) return id;
  }
  return null;
}

// Fixed in-app shortcut: opens dictation controls, never records or sends audio.
export const VOICE_DICTATION_SHORTCUT_LABEL = 'Ctrl+Space / ⌘+Space';
export function isVoiceDictationShortcut(e: Pick<KeyboardEvent,'code'|'ctrlKey'|'metaKey'|'shiftKey'|'altKey'|'repeat'|'isComposing'|'defaultPrevented'>): boolean {
  return !e.defaultPrevented && !e.isComposing && !e.repeat && !e.altKey && !e.shiftKey &&
    e.ctrlKey !== e.metaKey && e.code === 'Space';
}
