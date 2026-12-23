import { useState, useSyncExternalStore } from 'react';
import { FolderOpen, Monitor, Moon, RotateCcw, Sun } from 'lucide-react';
import { useAgentStore } from '../../store/useAgentStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useThemeStore, type ThemeMode } from '../../store/useThemeStore';
import { getWorkspace, subscribeWorkspace } from '../../tools/workspace';
import { SettingsSection, SettingRow, useSettingsFilter } from './SharedUI';

const options = [
  {id:'theme', text:'App theme appearance colors dark light system operating system'},
  {id:'workingdir', text:'Default working directory workspace folder read-only selection files permission'},
  {id:'startup', text:'Startup behavior restore open workspace previous selected session'},
  {id:'autosave', text:'Auto-save interval minutes backup frequency session history persistence'},
  {id:'language', text:'Language locale display English translation'},
  {id:'reset', text:'Reset appearance theme to original default dark'},
];

export function GeneralSettings({ searchQuery }: { searchQuery: string }) {
  const matches = useSettingsFilter(options, searchQuery);
  const mode = useThemeStore(s => s.mode), setMode = useThemeStore(s => s.setMode);
  const setView = useAgentStore(s => s.setView), sessionId = useAgentStore(s => s.currentSessionId);
  const onboarded = useSettingsStore(s => s.onboarding_complete);
  const [problem, setProblem] = useState('');
  const folderLabel = useSyncExternalStore(subscribeWorkspace, () => getWorkspace(sessionId)?.label);
  function chooseTheme(value: ThemeMode) {
    setProblem('');
    try { setMode(value); } catch { setProblem('This theme preference could not be saved on this device.'); }
  }
  const textClass = 'text-sm font-medium text-text-secondary';
  const buttonClass = 'flex w-full items-center justify-center gap-2 rounded-lg border border-border-subtle bg-bg-tertiary px-4 py-2 text-sm font-medium text-text-secondary hover:bg-bg-secondary disabled:cursor-default disabled:opacity-50';
  return <SettingsSection title="General" isVisible={matches.size>0}>
    <SettingRow title="App Theme" description="Choose a fixed theme or follow the operating system. This is the same preference as the theme buttons in the app header."
      isMatch={matches.has('theme')} searchQuery={searchQuery}>
      <div role="group" aria-label="App theme" className="flex w-full rounded-lg border border-border-subtle bg-bg-tertiary p-1">
        {([{value:'system',label:'System',Icon:Monitor},{value:'light',label:'Light',Icon:Sun},{value:'dark',label:'Dark',Icon:Moon}] as const).map(({value,label,Icon}) =>
          <button type="button" key={value} aria-pressed={mode===value} onClick={()=>chooseTheme(value)}
            className={'flex flex-1 items-center justify-center gap-2 rounded-md px-3 py-1.5 text-xs font-semibold transition-all '+(mode===value?'bg-bg-primary text-text-primary shadow-sm':'text-text-tertiary hover:text-text-secondary')}>
            <Icon size={14}/>{label}</button>)}
      </div>
    </SettingRow>
    {problem && <p role="alert" className="text-xs text-amber-400">{problem}</p>}
    <SettingRow title="Workspace Folder" description="There is no global default folder. In the workspace, open Options, then choose a folder for read access in the current session. Opening the workspace alone does not grant access."
      isMatch={matches.has('workingdir')} searchQuery={searchQuery}>
      <div className="w-full space-y-2">
        <p className="break-words text-xs text-text-tertiary">{folderLabel ? 'Selected for this session: '+folderLabel : 'No read folder is selected for this session.'}</p>
        <button type="button" className={buttonClass} onClick={()=>setView(onboarded?'workspace':'onboarding')}><FolderOpen size={14}/>{onboarded?'Open workspace':'Return to setup'}</button>
      </div>
    </SettingRow>
    <SettingRow title="Startup Behavior" description="After setup, the app opens the workspace with the last selected session, if one is saved. A different startup screen cannot be configured here."
      isMatch={matches.has('startup')} searchQuery={searchQuery}><span className={textClass}>Workspace</span></SettingRow>
    <SettingRow title="Session Saving" description="The app saves session and transcript changes locally. There is no configurable backup timer or manual-only mode."
      isMatch={matches.has('autosave')} searchQuery={searchQuery}><span className={textClass}>On change</span></SettingRow>
    <SettingRow title="Display Language" description="The interface is in English. Additional interface translations are not available in this build."
      isMatch={matches.has('language')} searchQuery={searchQuery}><span className={textClass}>English</span></SettingRow>
    <SettingRow title="Restore Default Theme" description="Restore Dark as the theme mode. This does not reset other preferences, access approvals, or sessions."
      isMatch={matches.has('reset')} searchQuery={searchQuery}>
      <button type="button" className={buttonClass} disabled={mode==='dark'} onClick={()=>chooseTheme('dark')}><RotateCcw size={14}/>Restore dark theme</button>
    </SettingRow>
  </SettingsSection>;
}
