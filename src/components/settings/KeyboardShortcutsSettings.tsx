import { useState } from 'react';
import { SettingsSection, useSettingsFilter } from './SharedUI';
import { ALTERNATES, SHORTCUTS, VOICE_DICTATION_SHORTCUT_LABEL, setShortcutBinding, shortcutLabel, useShortcutBindings, type ShortcutId } from '../../lib/appShortcuts';

const ids = Object.keys(SHORTCUTS) as ShortcutId[];
export function KeyboardShortcutsSettings({searchQuery}: {searchQuery:string}) {
  const bindings = useShortcutBindings(), [error,setError]=useState('');
  const matches=useSettingsFilter([...ids.map(id=>({id,text:SHORTCUTS[id].name+' keyboard shortcut keybinding '+shortcutLabel(id,bindings[id])})),
    {id:'voice-dictation',text:'Open voice dictation controls microphone keyboard shortcut '+VOICE_DICTATION_SHORTCUT_LABEL}],searchQuery);
  return <SettingsSection title="Keyboard Shortcuts" isVisible={matches.size>0}>
    <p className="text-sm text-text-secondary">Choose a shortcut for the focused Manus window. Changes are saved on this device. These are not system-wide shortcuts; your browser or operating system may reserve some keys.</p>
    {error && <p role="alert" className="text-sm text-amber-400">{error}</p>}
    <div className="overflow-hidden rounded-xl border border-border-subtle bg-bg-tertiary"><table className="w-full text-left text-sm">
      <thead className="border-b border-border-subtle bg-bg-secondary/50 text-xs uppercase tracking-wider text-text-tertiary"><tr><th className="px-5 py-3">Command</th><th className="px-5 py-3 text-right">Shortcut</th></tr></thead>
      <tbody className="divide-y divide-border-subtle/50">{ids.filter(id=>matches.has(id)).map(id=><tr key={id}>
        <td className="px-5 py-3 font-medium text-text-primary">{SHORTCUTS[id].name}</td>
        <td className="px-5 py-3 text-right"><select aria-label={'Shortcut for '+SHORTCUTS[id].name} value={bindings[id]} className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-xs text-text-secondary"
          onChange={e=>{setError(''); try { setShortcutBinding(id,e.target.value); } catch (err) { setError(err instanceof Error?err.message:'Could not save shortcut.'); }}}>
          <option value="default">{shortcutLabel(id,'default')} (default)</option>
          {ALTERNATES.map(v=><option key={v} value={v} disabled={ids.some(other=>other!==id && bindings[other]===v)}>{shortcutLabel(id,v)}</option>)}
        </select></td>
      </tr>)}{matches.has('voice-dictation')&&<tr>
        <td className="px-5 py-3 font-medium text-text-primary">Open voice dictation controls <p className="mt-1 text-xs font-normal text-text-tertiary">Workspace only; does not record or transcribe.</p></td>
        <td className="px-5 py-3 text-right text-xs text-text-secondary">{VOICE_DICTATION_SHORTCUT_LABEL} (fixed)</td>
      </tr>}</tbody></table></div>
    <p className="text-xs text-text-tertiary">Escape closes the command palette. To stop an agent task, use its Stop control.</p>
  </SettingsSection>;
}
