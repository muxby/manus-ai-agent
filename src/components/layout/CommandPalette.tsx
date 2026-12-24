


import React, { useCallback, useState, useEffect, useLayoutEffect, useRef } from 'react';
import { composerDrafts, type ComposerDraftScope } from '../../lib/composerDrafts';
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
  Wrench,
  X,
} from 'lucide-react';
import { actionForKey, shortcutLabel, useShortcutBindings, type ShortcutId } from '../../lib/appShortcuts';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useUIStore } from '../../store/useUIStore';
import { useAgentStore } from '../../store/useAgentStore';
import { useThemeStore } from '../../store/useThemeStore';
import { useTranscriptStore } from '../../store/useTranscriptStore';
import { snapshotTranscript, transcriptText } from '../../lib/sessionTranscriptExport';
import { nextPermissionFocus } from './permissionFocus';

interface CommandGroup {
  group: string;
  items: {
    id: string;
    label: string;
    icon: any;
    shortcut?: ShortcutId;
    description?: string;
    unavailable?: boolean;
  }[];
}

const BASE_COMMANDS: CommandGroup[] = [
  { group: 'Actions', items: [
    { id: 'new-session', label: 'New Session', icon: Zap, shortcut: 'new-session', description: 'Start a fresh agent conversation' },
    { id: 'settings', label: 'Open Settings', icon: Settings, shortcut: 'settings', description: 'Configure API keys and preferences' },
    { id: 'history', label: 'Open History', icon: History, description: 'Review previous sessions and usage' },
    { id: 'toggle-theme', label: 'Toggle Theme', icon: Moon, shortcut: 'toggle-theme', description: 'Switch between light and dark mode' },
    { id: 'export', label: 'Copy current session', icon: Download, description: 'Copy saved chat as Markdown, including visible file or note answers, without tool logs' },
  ]},
  { group: 'Tools', items: [
    { id: 'browser', label: 'Autonomous browsing unavailable', icon: Globe, unavailable: true, description: 'Default agent cannot browse websites. Manual browser/reference controls are separate.' },
    { id: 'code', label: 'Code execution unavailable', icon: Code2, unavailable: true, description: 'Default agent cannot execute Python, JavaScript, or shell commands.' },
    { id: 'search', label: 'Web search unavailable', icon: Search, unavailable: true, description: 'Default agent cannot perform live web searches.' },
    { id: 'diagnostics', label: 'Open Diagnostics', icon: Wrench, description: 'Open health checks and integrity tools' },
  ]}
];

// Only an explicit Copy action invokes this helper. A denied asynchronous
// clipboard request must not fall back after its palette has been dismissed.
async function writeTextToClipboard(text: string, panel: HTMLDialogElement, isCurrent: () => boolean) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    if (!isCurrent() || !panel.open || !panel.isConnected) throw Error('Clipboard unavailable.');
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.tabIndex = -1;
    // The app behind a native modal is inert; any explicit copy fallback
    // must be scoped to the active palette, not document.body.
    panel.appendChild(textarea);
    try {
      textarea.select();
      if (!document.execCommand('copy')) throw Error('Clipboard unavailable.');
    } finally { textarea.remove(); }
  }
}

function otherModalActive(panel: HTMLDialogElement | null): boolean {
  return Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"]'))
    .some(node => node !== panel && !node.closest('[hidden]') &&
      (!(node instanceof HTMLDialogElement) || node.open));
}

export const CommandPalette: React.FC = () => {
  const bindings = useShortcutBindings();
  const { commandPaletteOpen, setCommandPaletteOpen } = useUIStore();
  const { currentSessionId, sessions, addSession, setCurrentSession, setView } = useAgentStore();
  const { mode, setMode } = useThemeStore();
  const messagesBySession = useTranscriptStore(state => state.messagesBySession);
  const [search, setSearch] = useState('');
  const [copying, setCopying] = useState(false);
  const [copyProblem, setCopyProblem] = useState('');
  // A close and fresh open can be batched to the same visible boolean.
  // Count the opening explicitly so its scope and focus are always re-owned.
  const [openingRevision,setOpeningRevision]=useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const paletteEpoch = useRef(0);
  const paletteOwner = useRef<ComposerDraftScope|null>(null);
  const copyBusy = useRef(false);
  const backdropPressed = useRef(false);

  const close = useCallback(() => {
    ++paletteEpoch.current;
    copyBusy.current = false;
    paletteOwner.current = null;
    setCommandPaletteOpen(false);
  }, [setCommandPaletteOpen]);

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
  };

  const exportCurrentSession = async () => {
    const panel = dialog.current;
    if (!panel?.open || copyBusy.current || otherModalActive(panel)) return;
    const scope = paletteOwner.current;
    // A queue can select another session while the modal is open. Do not
    // copy that session (or use a stale asynchronous fallback) without a
    // fresh explicit palette opening owned by that selection.
    const ownsSelection = () => !!scope && composerDrafts.isCurrent(scope)
      && scope.owner === currentSessionId && useAgentStore.getState().currentSessionId === currentSessionId;
    if (!ownsSelection()) {
      setCopyProblem('The selected session changed. Close and reopen the command palette before copying.');
      return;
    }
    const session = sessions.find(item => item.id === currentSessionId);
    if (!session) { setCopyProblem('No current session is selected.'); return; }
    const epoch = paletteEpoch.current;
    const ownsPanel = () => paletteEpoch.current === epoch && dialog.current === panel &&
      panel.open && useUIStore.getState().commandPaletteOpen;
    const isCurrent = () => ownsPanel() && ownsSelection();
    copyBusy.current = true;
    setCopying(true); setCopyProblem('');
    try {
      const markdown = transcriptText(snapshotTranscript(session, messagesBySession[session.id] || []), 'markdown');
      await writeTextToClipboard(markdown, panel, () => isCurrent() && !otherModalActive(panel));
      if (isCurrent() && !otherModalActive(panel)) close();
      else if (ownsPanel() && !ownsSelection()) setCopyProblem('The selected session changed. Close and reopen the command palette before copying again.');
    } catch {
      if (ownsPanel()) setCopyProblem(ownsSelection()
        ? 'Copy did not finish. Use the selected session’s export options or try again.'
        : 'The selected session changed. Close and reopen the command palette before copying.');
    } finally {
      if (ownsPanel()) { copyBusy.current = false; setCopying(false); }
    }
  };

  const runCommand = (id: string) => {
    if (id === 'export') { void exportCurrentSession(); return; }
    close();
    switch (id) {
      case 'new-session':
        createNewSession();
        break;
      case 'settings':
        setView('settings');
        break;
      case 'history':
        setView('history');
        break;
      case 'toggle-theme':
        setMode(mode === 'dark' ? 'light' : 'dark');
        break;
      case 'diagnostics':
        setView('settings');
        try {
          window.localStorage.setItem('manus-settings-category', 'health');
        } catch {
          // ignore
        }
        window.dispatchEvent(new CustomEvent('manus:open-settings-category', { detail: { category: 'health' } }));
        break;
    }
  };

  useLayoutEffect(() => {
    if (!commandPaletteOpen) return;
    const panel = dialog.current;
    const previous = document.activeElement;
    const view = useAgentStore.getState().view;
    const scope = composerDrafts.getScope();
    paletteOwner.current = scope;
    ++paletteEpoch.current;
    copyBusy.current = false;
    backdropPressed.current = false;
    setSearch(''); setCopying(false); setCopyProblem('');
    try {
      // A real consent modal already in progress always takes priority.
      // Never show the palette above it or degrade to a hit-blocking overlay.
      if (!panel || otherModalActive(panel)) throw Error('Dialog unavailable.');
      if (!panel.open) panel.showModal();
      if (!panel.matches(':modal')) throw Error('Dialog unavailable.');
      input.current?.focus({preventScroll:true});
    } catch {
      if (panel?.open) panel.close();
      close();
    }
    return () => {
      ++paletteEpoch.current;
      copyBusy.current = false;
      paletteOwner.current = null;
      if (panel?.open) panel.close();
      if (composerDrafts.isCurrent(scope) && useAgentStore.getState().view === view && !otherModalActive(panel) &&
          previous instanceof HTMLElement && previous.isConnected &&
          !previous.matches(':disabled') && !previous.closest('[inert],[hidden]') &&
          previous.getClientRects().length > 0) previous.focus({preventScroll:true});
    };
  }, [commandPaletteOpen, openingRevision, close]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat || otherModalActive(dialog.current)) return;
      if (e.key === 'Escape' && useUIStore.getState().commandPaletteOpen) { e.preventDefault(); close(); return; }
      if (!useSettingsStore.getState().onboarding_complete) return;
      const action = actionForKey(e, bindings);
      if (!action) return;
      e.preventDefault();
      if (action === 'command-palette') {
        if (useUIStore.getState().commandPaletteOpen) close();
        else {setOpeningRevision(revision=>revision+1);setCommandPaletteOpen(true);}
      } else runCommand(action);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  const filteredCommands = BASE_COMMANDS.map(g => ({
     ...g,
     items: g.items.filter(i => i.label.toLowerCase().includes(search.toLowerCase()) || i.description?.toLowerCase().includes(search.toLowerCase()))
  })).filter(g => g.items.length > 0);

  if (!commandPaletteOpen) return null;
  return (
    <dialog
      ref={dialog}
      aria-modal="true"
      aria-label="Command palette"
      onCancel={event => {event.preventDefault(); close();}}
      onClose={event => {
        // A delayed native close from a discarded node cannot close a
        // freshly reopened palette instance.
        if (dialog.current === event.currentTarget && !event.currentTarget.open) close();
      }}
      onPointerDown={event => { backdropPressed.current = event.target === event.currentTarget; }}
      onPointerCancel={() => {backdropPressed.current = false;}}
      onClick={event => {
        if (backdropPressed.current && event.target === event.currentTarget) close();
        backdropPressed.current = false;
      }}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault(); event.stopPropagation();
          if (!event.repeat && !event.nativeEvent.isComposing) close();
          return;
        }
        if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
        event.preventDefault(); event.stopPropagation();
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input:not([disabled]), button:not([disabled])'))
          .filter(node => node.tabIndex >= 0 && !node.closest('[hidden],[inert]') && node.getClientRects().length > 0);
        const index = nextPermissionFocus(controls.findIndex(node => node === document.activeElement), controls.length, event.shiftKey);
        if (index >= 0) controls[index].focus();
      }}
      className="fixed inset-0 m-0 h-[100dvh] max-h-none w-screen max-w-none bg-transparent text-text-primary border-none p-0 overflow-y-auto open:flex open:items-start open:justify-center [&:not([open])]:hidden pt-[15vh] backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <div className="w-full max-w-xl glass rounded-2xl shadow-2xl relative overflow-hidden flex flex-col m-4 animate-in fade-in zoom-in-95 duration-150">
        <div className="p-4 border-b border-border-subtle flex items-center gap-3 bg-white/[0.03]">
          <Search className="text-text-tertiary" size={18} aria-hidden="true" />
          <input
            ref={input}
            id="cmd-palette-input"
            aria-label="Search commands"
            type="text"
            placeholder="What do you want to do?"
            className="flex-1 min-w-0 bg-transparent border-none outline-none text-text-primary placeholder:text-text-tertiary text-sm"
            value={search}
            onChange={event => setSearch(event.target.value)}
          />
          <button type="button" aria-label="Close command palette" onClick={close}
            className="flex items-center gap-1.5 px-2 py-1 rounded bg-white/5 border border-white/5 text-[10px] text-text-tertiary font-bold hover:bg-hover-overlay focus-visible:ring-1 focus-visible:ring-accent-purple">
            <X size={13} aria-hidden="true" /> ESC
          </button>
        </div>
        <div className="flex-1 max-h-[60vh] overflow-y-auto p-2 no-scrollbar">
          {filteredCommands.map(group => (
            <div key={group.group} className="mb-2">
              <h3 className="px-3 py-2 text-[10px] font-bold text-text-tertiary uppercase tracking-widest">{group.group}</h3>
              <div className="space-y-1">
                {group.items.map(item => (
                  <button key={item.id} type="button" onClick={() => runCommand(item.id)}
                    disabled={item.unavailable || (item.id === 'export' && copying)}
                    className="w-full flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-hover-overlay transition-all text-left group focus:bg-white/5 disabled:opacity-60 disabled:cursor-not-allowed">
                    <div className="w-9 h-9 bg-bg-tertiary rounded-lg flex items-center justify-center text-text-tertiary group-hover:text-accent-purple transition-colors">
                      <item.icon size={18} aria-hidden="true" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-text-primary">{item.label}</span>
                        {item.shortcut && <span className="text-[10px] text-text-tertiary bg-white/5 px-1.5 py-0.5 rounded font-mono">{shortcutLabel(item.shortcut,bindings[item.shortcut])}</span>}
                      </div>
                      <p className="text-[11px] text-text-tertiary truncate">{item.description}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ))}
          {filteredCommands.length === 0 && <p role="status" className="p-3 text-sm text-text-tertiary">No matching commands.</p>}
        </div>
        {copying && <p role="status" className="px-4 pb-3 text-xs text-text-tertiary">Copying current session…</p>}
        {copyProblem && <p role="alert" className="px-4 pb-3 text-xs text-amber-400">{copyProblem}</p>}
        <div className="p-3 border-t border-border-subtle bg-white/[0.02] flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-1 text-[10px] text-text-tertiary font-bold uppercase tracking-widest">
              <span className="bg-white/5 px-1 rounded">TAB</span> Navigate
            </div>
            <div className="flex items-center gap-1 text-[10px] text-text-tertiary font-bold uppercase tracking-widest">
              <span className="bg-white/5 px-4 rounded">ENTER</span> Select focused action
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Command size={14} className="text-accent-purple" aria-hidden="true" />
            <span className="text-[10px] font-bold text-text-tertiary uppercase tracking-widest">Manus Command Engine</span>
          </div>
        </div>
      </div>
    </dialog>
  );
};
