


import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Command,
  Search,
  Settings,
  History,
  Moon,
  Download,
  Zap,
  Globe,
  Code2,
  ClipboardList
} from 'lucide-react';
import { useUIStore } from '../../store/useUIStore';
import { ClipboardMonitor } from '../../agent-core/os/ClipboardMonitor';

interface CommandGroup {
  group: string;
  items: {
    id: string;
    label: string;
    icon: any;
    shortcut?: string;
    description?: string;
  }[];
}

const BASE_COMMANDS: CommandGroup[] = [
  { group: 'Actions', items: [
    { id: 'new-session', label: 'New Session', icon: Zap, shortcut: '⌘N', description: 'Start a fresh agent conversation' },
    { id: 'settings', label: 'Open Settings', icon: Settings, shortcut: '⌘,', description: 'Configure API keys and preferences' },
    { id: 'toggle-theme', label: 'Toggle Theme', icon: Moon, shortcut: '⌘T', description: 'Switch between light and dark mode' },
    { id: 'export', label: 'Export Current Session', icon: Download, shortcut: '⌘E', description: 'Download thread as Markdown' },
  ]},
  { group: 'Tools', items: [
    { id: 'browser', label: 'Run Browser', icon: Globe, description: 'Open autonomous browsing tool' },
    { id: 'code', label: 'Execute Code', icon: Code2, description: 'Run Python/JavaScript locally' },
    { id: 'search', label: 'Search Web', icon: Search, description: 'Query Google/Bing for latest info' },
  ]}
];

export const CommandPalette: React.FC = () => {
  const { commandPaletteOpen, setCommandPaletteOpen } = useUIStore();
  const [search, setSearch] = useState('');
  const [clipboardHistory, setClipboardHistory] = useState<string[]>([]);

  useEffect(() => {
    if (commandPaletteOpen) {
       setClipboardHistory(ClipboardMonitor.getHistory());
       setTimeout(() => {
          const input = document.getElementById('cmd-palette-input');
          if (input) input.focus();
       }, 50);
    } else {
       setSearch('');
    }
  }, [commandPaletteOpen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setCommandPaletteOpen(!commandPaletteOpen);
      }
      if (e.key === 'Escape') setCommandPaletteOpen(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [commandPaletteOpen, setCommandPaletteOpen]);

  const filteredCommands = BASE_COMMANDS.map(g => ({
     ...g,
     items: g.items.filter(i => i.label.toLowerCase().includes(search.toLowerCase()) || i.description?.toLowerCase().includes(search.toLowerCase()))
  })).filter(g => g.items.length > 0);

  const filteredClipboard = clipboardHistory.filter(c => c.toLowerCase().includes(search.toLowerCase())).slice(0, 5);

  return (
    <AnimatePresence>
      {commandPaletteOpen && (
        <div className="fixed inset-0 z-[1000] flex items-start justify-center pt-[15vh]">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setCommandPaletteOpen(false)}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: -20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -20 }}
            className="w-full max-w-xl glass rounded-2xl shadow-2xl relative overflow-hidden flex flex-col m-4"
          >
            <div className="p-4 border-b border-border-subtle flex items-center gap-3 bg-white/[0.03]">
              <Search className="text-text-tertiary" size={18} />
              <input
                id="cmd-palette-input"
                autoFocus
                type="text"
                placeholder="What do you want to do?"
                className="flex-1 bg-transparent border-none outline-none text-text-primary placeholder:text-text-tertiary text-sm"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-white/5 border border-white/5 text-[10px] text-text-tertiary font-bold">
                 ESC
              </div>
            </div>

            <div className="flex-1 max-h-[60vh] overflow-y-auto p-2 no-scrollbar">
               {filteredCommands.map((group) => (
                 <div key={group.group} className="mb-2">
                    <h3 className="px-3 py-2 text-[10px] font-bold text-text-tertiary uppercase tracking-widest">{group.group}</h3>
                    <div className="space-y-1">
                       {group.items.map((item) => (
                         <button
                           key={item.id}
                           className="w-full flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-white/5 transition-all text-left group focus:bg-white/5"
                         >
                           <div className="w-9 h-9 bg-bg-tertiary rounded-lg flex items-center justify-center text-text-tertiary group-hover:text-accent-purple transition-colors">
                              <item.icon size={18} />
                           </div>
                           <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between">
                                 <span className="text-sm font-medium text-text-primary">{item.label}</span>
                                 {item.shortcut && (
                                   <span className="text-[10px] text-text-tertiary bg-white/5 px-1.5 py-0.5 rounded font-mono">{item.shortcut}</span>
                                 )}
                              </div>
                              <p className="text-[11px] text-text-tertiary truncate">{item.description}</p>
                           </div>
                         </button>
                       ))}
                    </div>
                 </div>
               ))}

               {filteredClipboard.length > 0 && (
                 <div className="mb-2">
                    <h3 className="px-3 py-2 text-[10px] font-bold text-text-tertiary uppercase tracking-widest">Clipboard History (Press to paste)</h3>
                    <div className="space-y-1">
                       {filteredClipboard.map((text, idx) => (
                         <button
                           key={idx}
                           onClick={() => {
                             navigator.clipboard.writeText(text);
                             setCommandPaletteOpen(false);
                           }}
                           className="w-full flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-white/5 transition-all text-left group focus:bg-white/5"
                         >
                           <div className="w-9 h-9 bg-bg-tertiary rounded-lg flex items-center justify-center text-text-tertiary group-hover:text-accent-teal transition-colors">
                              <ClipboardList size={18} />
                           </div>
                           <div className="flex-1 min-w-0">
                              <div className="text-sm font-medium text-text-primary line-clamp-1">{text}</div>
                              <p className="text-[11px] text-text-tertiary truncate">Click to copy back to clipboard</p>
                           </div>
                         </button>
                       ))}
                    </div>
                 </div>
               )}
            </div>

            <div className="p-3 border-t border-border-subtle bg-white/[0.02] flex items-center justify-between">
               <div className="flex items-center gap-4">
                  <div className="flex items-center gap-1 text-[10px] text-text-tertiary font-bold uppercase tracking-widest">
                     <span className="bg-white/5 px-1 rounded">↑↓</span>
                     Navigate
                  </div>
                  <div className="flex items-center gap-1 text-[10px] text-text-tertiary font-bold uppercase tracking-widest">
                     <span className="bg-white/5 px-4 rounded">ENTER</span>
                     Select
                  </div>
               </div>
               <div className="flex items-center gap-2">
                  <Command size={14} className="text-accent-purple" />
                  <span className="text-[10px] font-bold text-text-tertiary uppercase tracking-widest">Manus Command Engine</span>
               </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

