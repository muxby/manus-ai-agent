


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
  ClipboardList,
  Wrench,
} from 'lucide-react';
import { actionForKey, shortcutLabel, useShortcutBindings, type ShortcutId } from '../../lib/appShortcuts';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useUIStore } from '../../store/useUIStore';
import { useAgentStore } from '../../store/useAgentStore';
import { useThemeStore } from '../../store/useThemeStore';
import { exportTranscriptMarkdown, useTranscriptStore } from '../../store/useTranscriptStore';
import { ClipboardMonitor } from '../../agent-core/os/ClipboardMonitor';

interface CommandGroup {
  group: string;
  items: {
    id: string;
    label: string;
    icon: any;
    shortcut?: ShortcutId;
    description?: string;
  }[];
}

const BASE_COMMANDS: CommandGroup[] = [
  { group: 'Actions', items: [
    { id: 'new-session', label: 'New Session', icon: Zap, shortcut: 'new-session', description: 'Start a fresh agent conversation' },
    { id: 'settings', label: 'Open Settings', icon: Settings, shortcut: 'settings', description: 'Configure API keys and preferences' },
    { id: 'history', label: 'Open History', icon: History, description: 'Review previous sessions and usage' },
    { id: 'toggle-theme', label: 'Toggle Theme', icon: Moon, shortcut: 'toggle-theme', description: 'Switch between light and dark mode' },
    { id: 'export', label: 'Copy current session', icon: Download, description: 'Copy this thread as Markdown' },
  ]},
  { group: 'Tools', items: [
    { id: 'browser', label: 'Run Browser', icon: Globe, description: 'Open autonomous browsing tool' },
    { id: 'code', label: 'Execute Code', icon: Code2, description: 'Run Python/JavaScript locally' },
    { id: 'search', label: 'Search Web', icon: Search, description: 'Query Google/Bing for latest info' },
    { id: 'diagnostics', label: 'Run Diagnostics', icon: Wrench, description: 'Open health checks and integrity tools' },
  ]}
];

async function writeTextToClipboard(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    document.body.removeChild(textarea);
  }
}

export const CommandPalette: React.FC = () => {
  const bindings = useShortcutBindings();
  const { commandPaletteOpen, setCommandPaletteOpen } = useUIStore();
  const { currentSessionId, sessions, addSession, setCurrentSession, setView } = useAgentStore();
  const { mode, setMode } = useThemeStore();
  const { messagesBySession, eventsBySession, summariesBySession } = useTranscriptStore();
  const [search, setSearch] = useState('');
  const [clipboardHistory, setClipboardHistory] = useState<string[]>([]);

  const close = () => {
    setCommandPaletteOpen(false);
    window.setTimeout(() => setCommandPaletteOpen(false), 0);
  };

  const insertComposerText = (text: string) => {
    window.dispatchEvent(new CustomEvent('manus:insert-composer-text', { detail: { text } }));
    setView('workspace');
    close();
  };

  const createNewSession = () => {
    const id = `session_${Date.now()}`;
    addSession({
      id,
      title: 'New Session',
      status: 'idle',
      timestamp: Date.now(),
    });
    setCurrentSession(id);
    setView('workspace');
    close();
  };

  const exportCurrentSession = async () => {
    if (!currentSessionId) return;
    const session = sessions.find((item) => item.id === currentSessionId);
    const markdown = exportTranscriptMarkdown(
      session?.title || 'New Session',
      messagesBySession[currentSessionId] || [],
      eventsBySession[currentSessionId] || [],
      summariesBySession[currentSessionId]
    );
    await writeTextToClipboard(markdown);
    close();
  };

  const runCommand = (id: string) => {
    close();

    switch (id) {
      case 'new-session':
        createNewSession();
        break;
      case 'settings':
        setView('settings');
        close();
        break;
      case 'history':
        setView('history');
        close();
        break;
      case 'toggle-theme':
        setMode(mode === 'dark' ? 'light' : 'dark');
        close();
        break;
      case 'export':
        void exportCurrentSession();
        break;
      case 'browser':
        insertComposerText('Use the browser tool to inspect this page and summarize findings: ');
        break;
      case 'code':
        insertComposerText('Execute and explain this code safely, including inputs, outputs, and any errors:\n\n```');
        break;
      case 'search':
        insertComposerText('Search the web for current information about: ');
        break;
      case 'diagnostics':
        setView('settings');
        try {
          window.localStorage.setItem('manus-settings-category', 'health');
        } catch {
          // ignore
        }
        window.dispatchEvent(new CustomEvent('manus:open-settings-category', { detail: { category: 'health' } }));
        close();
        break;
      default:
        close();
    }
  };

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
      if (e.defaultPrevented || e.isComposing || e.repeat || document.querySelector('[aria-modal="true"]')) return;
      if (e.key === 'Escape' && commandPaletteOpen) { e.preventDefault(); close(); return; }
      if (!useSettingsStore.getState().onboarding_complete) return;
      const action = actionForKey(e, bindings);
      if (!action) return;
      e.preventDefault();
      if (action === 'command-palette') setCommandPaletteOpen(!commandPaletteOpen);
      else runCommand(action);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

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
                            onClick={() => runCommand(item.id)}
                            className="w-full flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-hover-overlay transition-all text-left group focus:bg-white/5"
                            type="button"
                          >
                           <div className="w-9 h-9 bg-bg-tertiary rounded-lg flex items-center justify-center text-text-tertiary group-hover:text-accent-purple transition-colors">
                              <item.icon size={18} />
                           </div>
                           <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between">
                                 <span className="text-sm font-medium text-text-primary">{item.label}</span>
                                 {item.shortcut && (
                                   <span className="text-[10px] text-text-tertiary bg-white/5 px-1.5 py-0.5 rounded font-mono">{shortcutLabel(item.shortcut, bindings[item.shortcut])}</span>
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
                           className="w-full flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-hover-overlay transition-all text-left group focus:bg-white/5"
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
                     <span className="bg-white/5 px-1 rounded">TAB</span>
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
