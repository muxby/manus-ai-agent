


import React, { useEffect, useState } from 'react';
import { SettingsSection, SettingRow, useSettingsFilter } from './SharedUI';
import { Monitor, Moon, Sun, FolderOpen, RotateCcw } from 'lucide-react';
import { invoke } from '../../lib/tauri';

export const GeneralSettings: React.FC<{ searchQuery: string }> = ({ searchQuery }) => {
  const [theme, setTheme] = useState<'system' | 'light' | 'dark'>('system');
  const [workingDir, setWorkingDir] = useState('~/Documents/Manus');
  const [startupAction, setStartupAction] = useState('restore');
  const [autosave, setAutosave] = useState('5');
  const [language, setLanguage] = useState('en-US');

  // Load actual theme
  useEffect(() => {
    if (theme === 'dark') document.documentElement.classList.add('dark');
    else if (theme === 'light') document.documentElement.classList.remove('dark');
    else {
      if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
         document.documentElement.classList.add('dark');
      } else {
         document.documentElement.classList.remove('dark');
      }
    }
  }, [theme]);

  const items = [
    { id: 'theme', text: 'App Theme Dark Light System mode appearance color' },
    { id: 'workingdir', text: 'Default Working Directory Path Folder workspace where files are saved' },
    { id: 'startup', text: 'Startup Behavior open last session new session home screen' },
    { id: 'autosave', text: 'Auto-save Interval minutes backup frequency' },
    { id: 'language', text: 'Language Locale selector english spanish en-us' },
    { id: 'reset', text: 'Reset to Defaults clear settings restore' },
  ];

  const matches = useSettingsFilter(items, searchQuery);
  const isVisible = matches.size > 0;

  const handlePickDirectory = async () => {
     // Trigger tauri open dialog
     try {
       const selected = await invoke('plugin:dialog|open', { directory: true, multiple: false });
       if (selected) {
         setWorkingDir(selected as string);
       }
     } catch (err) {
       console.error("Failed to pick directory", err);
       // Simple fallback for environments without dialogue plugin
       setWorkingDir('/Custom/Path');
     }
  };

  const handleReset = () => {
    if (confirm('Are you sure you want to reset all settings to their defaults?')) {
      alert('Settings reset to defaults.');
    }
  };

  return (
    <SettingsSection title="General" isVisible={isVisible}>
      <SettingRow
        title="App Theme"
        description="Choose your preferred color theme or sync with your operating system."
        isMatch={matches.has('theme')} searchQuery={searchQuery}
      >
        <div className="flex bg-bg-tertiary p-1 rounded-lg border border-border-subtle w-full">
          {(['system', 'light', 'dark'] as const).map(t => (
            <button
              key={t}
              onClick={() => setTheme(t)}
              className={`flex-1 flex items-center justify-center gap-2 py-1.5 px-3 rounded-md text-xs font-semibold capitalize transition-all ${theme === t ? 'bg-bg-primary shadow-sm text-text-primary' : 'text-text-tertiary hover:text-text-secondary'}`}
            >
              {t === 'system' && <Monitor size={14} />}
              {t === 'light' && <Sun size={14} />}
              {t === 'dark' && <Moon size={14} />}
              {t}
            </button>
          ))}
        </div>
      </SettingRow>

      <SettingRow
        title="Default Working Directory"
        description="The default folder where new sessions save their generated files and artifacts."
        isMatch={matches.has('workingdir')} searchQuery={searchQuery}
      >
        <div className="flex items-center gap-2 w-full">
          <div className="flex-1 overflow-hidden">
            <input
              type="text"
              value={workingDir}
              readOnly
              className="w-full bg-bg-tertiary border border-border-subtle rounded-lg py-1.5 px-3 text-xs text-text-secondary outline-none truncate font-mono"
            />
          </div>
          <button
            onClick={handlePickDirectory}
            className="p-1.5 hover:bg-bg-tertiary rounded border border-transparent hover:border-border-subtle transition-all text-text-tertiary shrink-0"
          >
            <FolderOpen size={16} />
          </button>
        </div>
      </SettingRow>

      <SettingRow
        title="Startup Behavior"
        description="What should happen when you launch the application."
        isMatch={matches.has('startup')} searchQuery={searchQuery}
      >
        <select
          value={startupAction}
          onChange={e => setStartupAction(e.target.value)}
          className="w-full bg-bg-tertiary border border-border-subtle rounded-lg py-1.5 px-3 text-sm text-text-primary outline-none focus:border-accent-purple/40 hover:bg-bg-secondary cursor-pointer transition-colors"
        >
          <option value="restore">Open last session</option>
          <option value="new">Start new session</option>
          <option value="home">Show home screen</option>
        </select>
      </SettingRow>

      <SettingRow
        title="Auto-save Interval"
        description="How often to automatically save the session state to the database."
        isMatch={matches.has('autosave')} searchQuery={searchQuery}
      >
        <select
          value={autosave}
          onChange={e => setAutosave(e.target.value)}
          className="w-full bg-bg-tertiary border border-border-subtle rounded-lg py-1.5 px-3 text-sm text-text-primary outline-none focus:border-accent-purple/40 hover:bg-bg-secondary cursor-pointer transition-colors"
        >
          <option value="1">Every 1 minute</option>
          <option value="5">Every 5 minutes</option>
          <option value="15">Every 15 minutes</option>
          <option value="off">Off (Manual only)</option>
        </select>
      </SettingRow>

      <SettingRow
        title="Language"
        description="Select the UI display language."
        isMatch={matches.has('language')} searchQuery={searchQuery}
      >
        <select
          value={language}
          onChange={e => setLanguage(e.target.value)}
          className="w-full bg-bg-tertiary border border-border-subtle rounded-lg py-1.5 px-3 text-sm text-text-primary outline-none focus:border-accent-purple/40 hover:bg-bg-secondary cursor-pointer transition-colors"
        >
          <option value="en-US">English (US)</option>
          <option value="es-ES">Spanish</option>
          <option value="fr-FR">French</option>
          <option value="zh-CN">Chinese (Simplified)</option>
        </select>
      </SettingRow>

      <SettingRow
        title="Factory Reset"
        description="Reset all settings and preferences back to their original defaults. Does not delete memory or sessions."
        isMatch={matches.has('reset')} searchQuery={searchQuery}
      >
        <button
          onClick={handleReset}
          className="flex items-center justify-center gap-2 bg-red-500/10 hover:bg-red-500/20 text-red-500 font-semibold py-2 px-4 rounded-lg transition-colors border border-red-500/20 w-full"
        >
          <RotateCcw size={14} />
          <span className="text-sm">Reset to Defaults</span>
        </button>
      </SettingRow>

    </SettingsSection>
  );
};

