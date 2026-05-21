


import React, { useState } from 'react';
import { SettingsSection, useSettingsFilter } from './SharedUI';
import { Edit2, Keyboard } from 'lucide-react';
import { invoke } from '../../lib/tauri';

export const KeyboardShortcutsSettings: React.FC<{ searchQuery: string }> = ({ searchQuery }) => {
  const [shortcuts, setShortcuts] = useState([
    { id: 'new_session', name: 'New Session', keys: ['⌘', 'N'] },
    { id: 'command_palette', name: 'Command Palette', keys: ['⌘', 'K'] },
    { id: 'toggle_sidebar', name: 'Toggle Sidebar', keys: ['⌘', 'B'] },
    { id: 'cancel_operation', name: 'Cancel Agent Operation', keys: ['Esc'] },
    { id: 'settings', name: 'Open Settings', keys: ['⌘', ','] },
    { id: 'global_invoke', name: 'Global Invoke (System-wide)', keys: ['⌥', 'Space'], isGlobal: true },
    { id: 'dummy_conflict', name: 'Conflicting Command (Demo)', keys: ['⌘', 'N'] }, // Adding a fake conflict to demo
  ]);

  const [editingId, setEditingId] = useState<string | null>(null);

  const items = shortcuts.map(s => ({ id: s.id, text: `${s.name} ${s.keys.join(' ')} shortcut key map` }));
  const matches = useSettingsFilter(items, searchQuery);
  const isVisible = matches.size > 0;

  const startEdit = (id: string) => {
    setEditingId(id);
    // In real app, we'd setup a global keydown listener here to capture next sequence
  };

  const getConflicts = () => {
    const counts = new Map<string, number>();
    for (const s of shortcuts) {
      const keyStr = s.keys.join('+');
      counts.set(keyStr, (counts.get(keyStr) || 0) + 1);
    }
    return counts;
  };

  const conflictCounts = getConflicts();

  return (
    <SettingsSection title="Keyboard Shortcuts" isVisible={isVisible}>

      <div className="bg-bg-tertiary border border-border-subtle rounded-xl overflow-hidden">
         <table className="w-full text-left text-sm">
           <thead className="bg-bg-secondary/50 border-b border-border-subtle text-text-tertiary text-xs uppercase tracking-wider font-semibold">
             <tr>
               <th className="px-5 py-3 font-medium">Command</th>
               <th className="px-5 py-3 font-medium text-right">Keybinding</th>
             </tr>
           </thead>
           <tbody className="divide-y divide-border-subtle/50">
             {shortcuts.map(s => {
               const isMatch = matches.has(s.id);
               if (searchQuery && !isMatch) return null;

               const isConflict = conflictCounts.get(s.keys.join('+'))! > 1;

               return (
                  <tr key={s.id} className="group hover:bg-bg-secondary/30 transition-colors">
                    <td className="px-5 py-3">
                       <div className="flex flex-col gap-0.5">
                         <span className="text-text-primary font-medium">{s.name}</span>
                         {s.isGlobal && <span className="text-[10px] text-accent-purple tracking-widest uppercase font-bold">System-wide Global</span>}
                         {isConflict && <span className="text-[10px] text-red-500 tracking-widest uppercase font-bold mt-0.5">Conflict detected</span>}
                       </div>
                    </td>
                    <td className="px-5 py-3 text-right">
                       {editingId === s.id ? (
                          <div className="inline-flex items-center gap-2 bg-accent-purple/20 text-accent-purple px-3 py-1.5 rounded outline outline-1 outline-accent-purple/50 animate-pulse font-mono text-xs shadow-inner">
                            Listening...
                          </div>
                       ) : (
                          <button
                            onClick={() => startEdit(s.id)}
                            className={`inline-flex items-center gap-1.5 hover:bg-bg-secondary px-2 py-1.5 rounded transition-colors group/btn border border-transparent hover:border-border-subtle ${isConflict ? 'outline outline-1 outline-red-500/50 bg-red-500/5' : ''}`}
                          >
                             <div className="flex items-center gap-1">
                               {s.keys.map((k, i) => (
                                 <kbd key={i} className={`border border-b-2 rounded px-1.5 min-w-[20px] h-6 flex items-center justify-center text-xs font-mono font-bold shadow-sm ${isConflict ? 'bg-red-500/10 border-red-500/30 text-red-500' : 'bg-bg-primary border-border-subtle text-text-secondary'}`}>
                                   {k}
                                 </kbd>
                               ))}
                             </div>
                             <Edit2 size={12} className="opacity-0 group-hover/btn:opacity-50 text-text-tertiary ml-1" />
                          </button>
                       )}
                    </td>
                  </tr>
               );
             })}
           </tbody>
         </table>
      </div>

    </SettingsSection>
  );
};

