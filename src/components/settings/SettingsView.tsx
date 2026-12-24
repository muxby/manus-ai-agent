


import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Settings as SettingsIcon, Cpu, Key, Shield, Database, Keyboard,
  Info, ArrowLeft, Search, Server, Activity, Rocket, CheckCircle2,
  RotateCcw
} from 'lucide-react';
import { useAgentStore } from '../../store/useAgentStore';
import { useSettingsStore } from '../../store/useSettingsStore';

import { GeneralSettings } from './GeneralSettings';
import { AIModelsSettings } from './AIModelsSettings';
import { APIKeysSettings } from './APIKeysSettings';
import { ToolPermissionsSettings } from './ToolPermissionsSettings';
import { MemoryStorageSettings } from './MemoryStorageSettings';
import { KeyboardShortcutsSettings } from './KeyboardShortcutsSettings';
import { MCPServersSettings } from './MCPServersSettings';
import { AuditLogSettings } from './AuditLogSettings';
import { AboutSettings } from './AboutSettings';
import { HealthDashboardSettings } from './HealthDashboard';
import { SettingsSection, SettingRow, useSettingsFilter } from './SharedUI';

import { PrivacySettings } from './PrivacySettings';

export type SettingsCategory = 'setup' | 'general' | 'models' | 'apikeys' | 'tools' | 'mcp' | 'storage' | 'shortcuts' | 'privacy' | 'audit' | 'about' | 'health';

const SETTINGS_CATEGORIES: SettingsCategory[] = ['setup', 'general', 'models', 'apikeys', 'tools', 'mcp', 'storage', 'shortcuts', 'privacy', 'audit', 'about', 'health'];

const SetupSettings: React.FC<{
  searchQuery: string;
  onOpenCategory: (category: SettingsCategory) => void;
}> = ({ searchQuery, onOpenCategory }) => {
  const { onboarding_complete, setOnboardingComplete, modelConfig } = useSettingsStore();
  const { setView } = useAgentStore();
  const items = [
    {
      id: 'status',
      text: 'setup onboarding status first run wizard complete incomplete startup',
    },
    {
      id: 'run',
      text: 'run setup again restart onboarding model provider permissions first task',
    },
    {
      id: 'credentials',
      text: 'api key access point endpoint model provider credentials',
    },
  ];
  const matches = useSettingsFilter(items, searchQuery);
  const isVisible = matches.size > 0;

  const runSetupAgain = () => {
    setOnboardingComplete(false);
    setView('onboarding');
  };

  const markSetupComplete = () => {
    setOnboardingComplete(true);
    setView('workspace');
  };

  return (
    <SettingsSection title="Starting Setup" isVisible={isVisible}>
      <SettingRow
        title="Setup Status"
        description={`Provider: ${modelConfig.provider} - Model: ${modelConfig.model ?? 'default model'}`}
        isMatch={matches.has('status')}
        searchQuery={searchQuery}
      >
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
            onboarding_complete
              ? 'border-accent-teal/30 bg-accent-teal/10 text-accent-teal'
              : 'border-yellow-500/30 bg-yellow-500/10 text-yellow-300'
          }`}
        >
          <CheckCircle2 size={13} />
          {onboarding_complete ? 'Complete' : 'Incomplete'}
        </span>
      </SettingRow>

      <SettingRow
        title="Startup Wizard"
        description="Reopen the first-run setup for provider, API access point, key, permissions, and first task."
        isMatch={matches.has('run')}
        searchQuery={searchQuery}
      >
        <div className="flex w-full gap-2">
          <button
            onClick={runSetupAgain}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-accent-purple px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-accent-purple/90"
            type="button"
          >
            <RotateCcw size={13} />
            Run Setup
          </button>
          <button
            onClick={markSetupComplete}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-2 text-xs font-semibold text-text-secondary transition-colors hover:text-text-primary"
            type="button"
          >
            Done
          </button>
        </div>
      </SettingRow>

      <SettingRow
        title="Provider Credentials"
        description="Manage API access points, API keys, primary model, and fallback order from settings."
        isMatch={matches.has('credentials')}
        searchQuery={searchQuery}
      >
        <div className="flex w-full gap-2">
          <button
            onClick={() => onOpenCategory('apikeys')}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-2 text-xs font-semibold text-text-secondary transition-colors hover:text-text-primary"
            type="button"
          >
            <Key size={13} />
            API
          </button>
          <button
            onClick={() => onOpenCategory('models')}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-2 text-xs font-semibold text-text-secondary transition-colors hover:text-text-primary"
            type="button"
          >
            <Cpu size={13} />
            Models
          </button>
        </div>
      </SettingRow>
    </SettingsSection>
  );
};

function getInitialCategory(): SettingsCategory {
  try {
    const stored = window.localStorage.getItem('manus-settings-category') as SettingsCategory | null;
    if (stored && SETTINGS_CATEGORIES.includes(stored)) {
      window.localStorage.removeItem('manus-settings-category');
      return stored;
    }
  } catch {
    // ignore
  }
  return 'setup';
}

export const SettingsView: React.FC = () => {
  const [activeCategory, setActiveCategory] = useState<SettingsCategory>(getInitialCategory);
  const [searchQuery, setSearchQuery] = useState('');
  const contentRef = useRef<HTMLDivElement>(null);
  const hasSearch = searchQuery.length > 0;
  // Each category is a separate page. Do not carry the scroll position of a
  // deep endpoint or preferences row into the next category. Reset after the
  // new content commits, before painting or accessibility navigation.
  useLayoutEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [activeCategory, hasSearch]);
  const { setView } = useAgentStore();

  const categories = [
    { id: 'setup', label: 'Setup', icon: Rocket },
    { id: 'general', label: 'General', icon: SettingsIcon },
    { id: 'models', label: 'AI Models', icon: Cpu },
    { id: 'apikeys', label: 'API Keys', icon: Key },
    { id: 'tools', label: 'Tool Permissions', icon: Shield },
    { id: 'audit', label: 'Audit Log', icon: Shield },
    { id: 'mcp', label: 'MCP Servers', icon: Server },
    { id: 'health', label: 'Health', icon: Activity },
    { id: 'storage', label: 'Memory & Storage', icon: Database },
    { id: 'shortcuts', label: 'Keyboard Shortcuts', icon: Keyboard },
    { id: 'privacy', label: 'Privacy & Security', icon: Shield },
    { id: 'about', label: 'About', icon: Info },
  ] as const;

  useEffect(() => {
    const onOpenCategory = (event: Event) => {
      const category = (event as CustomEvent<{ category?: SettingsCategory }>).detail?.category;
      if (category && SETTINGS_CATEGORIES.includes(category)) {
        setActiveCategory(category);
        setSearchQuery('');
      }
    };

    window.addEventListener('manus:open-settings-category', onOpenCategory);
    return () => window.removeEventListener('manus:open-settings-category', onOpenCategory);
  }, []);

  return (
    <div className="flex flex-col h-full bg-bg-primary text-text-primary">
      {/* Header */}
      <div className="h-16 border-b border-border-subtle flex items-center px-6 gap-6 bg-bg-secondary shrink-0">
        <button
          aria-label="Back to workspace"
          onClick={() => setView('workspace')}
          className="p-2 hover:bg-bg-tertiary rounded-lg transition-colors text-text-tertiary hover:text-text-primary -ml-2"
        >
          <ArrowLeft size={18} />
        </button>
        <h1 className="text-lg font-bold">Settings</h1>

        <div className="flex-1 max-w-xl ml-8">
          <div className="relative group">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary group-focus-within:text-accent-purple transition-colors" size={16} />
            <input
              type="text"
              placeholder="Search settings..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-bg-tertiary border border-border-subtle focus:border-accent-purple/40 outline-none rounded-xl py-2.5 pl-10 pr-4 text-sm text-text-primary transition-all shadow-inner"
            />
          </div>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden">
        {/* Sidebar */}
        <div className="w-64 border-r border-border-subtle bg-bg-secondary/50 overflow-y-auto shrink-0 py-4 px-3 flex flex-col gap-1">
          {categories.map(cat => (
            <button
              key={cat.id}
              onClick={() => { setActiveCategory(cat.id as SettingsCategory); setSearchQuery(''); }}
              className={`
                flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all
                ${activeCategory === cat.id && !searchQuery ? 'bg-accent-purple text-white shadow-md' : 'text-text-tertiary hover:bg-bg-tertiary hover:text-text-secondary'}
              `}
            >
              <cat.icon size={16} />
              {cat.label}
            </button>
          ))}
        </div>

        {/* Content Area */}
        <div className="flex-1 overflow-y-auto bg-bg-primary relative" id="settings-content-area" ref={contentRef}>
          <div className="max-w-4xl mx-auto py-8 px-8 flex flex-col gap-12 pb-32">
            {/* If querying, we show all sections but filter inside them or dim non-matches. If not, just one. */}
            {(!searchQuery || searchQuery.length > 0) && (
              <>
                {(activeCategory === 'setup' || searchQuery) && (
                  <SetupSettings
                    searchQuery={searchQuery}
                    onOpenCategory={(category) => {
                      setActiveCategory(category);
                      setSearchQuery('');
                    }}
                  />
                )}
                {(activeCategory === 'general' || searchQuery) && <GeneralSettings searchQuery={searchQuery} />}
                {(activeCategory === 'models' || searchQuery) && <AIModelsSettings searchQuery={searchQuery} onManageEndpoints={() => {
                  setActiveCategory('apikeys');
                  setSearchQuery('');
                  document.getElementById('settings-content-area')?.scrollTo(0, 0);
                }} />}
                {(activeCategory === 'apikeys' || searchQuery) && <APIKeysSettings searchQuery={searchQuery} />}
                {(activeCategory === 'tools' || searchQuery) && <ToolPermissionsSettings searchQuery={searchQuery} />}
                {(activeCategory === 'audit' || searchQuery) && <AuditLogSettings searchQuery={searchQuery} />}
                {(activeCategory === 'mcp' || searchQuery) && <MCPServersSettings searchQuery={searchQuery} />}
                {(activeCategory === 'health' || searchQuery) && <HealthDashboardSettings searchQuery={searchQuery} />}
                {(activeCategory === 'storage' || searchQuery) && <MemoryStorageSettings searchQuery={searchQuery} />}
                {(activeCategory === 'shortcuts' || searchQuery) && <KeyboardShortcutsSettings searchQuery={searchQuery} />}

                {(activeCategory === 'privacy' || searchQuery) && <PrivacySettings searchQuery={searchQuery} onOpenCategory={(category)=>{setActiveCategory(category);setSearchQuery('');document.getElementById('settings-content-area')?.scrollTo(0,0);}} />}
                {(activeCategory === 'about' || searchQuery) && <AboutSettings searchQuery={searchQuery} />}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
