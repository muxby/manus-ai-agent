


import React, { useState, useMemo, useRef } from 'react';
import { motion } from 'motion/react';
import {
  Settings as SettingsIcon, Cpu, Key, Shield, Database, Keyboard,
  Info, ArrowLeft, Search, Server
} from 'lucide-react';
import { useAgentStore } from '../../store/useAgentStore';
import Fuse from 'fuse.js';

import { GeneralSettings } from './GeneralSettings';
import { AIModelsSettings } from './AIModelsSettings';
import { APIKeysSettings } from './APIKeysSettings';
import { ToolPermissionsSettings } from './ToolPermissionsSettings';
import { MemoryStorageSettings } from './MemoryStorageSettings';
import { KeyboardShortcutsSettings } from './KeyboardShortcutsSettings';
import { MCPServersSettings } from './MCPServersSettings';
import { AuditLogSettings } from './AuditLogSettings';
import { HealthDashboardSettings } from './HealthDashboard';

const PrivacySettings: React.FC<{searchQuery: string}> = () => <div className="p-6 text-text-secondary">Privacy settings coming soon.</div>;
const AboutSettings: React.FC<{searchQuery: string}> = () => <div className="p-6 text-text-secondary">About page coming soon.</div>;

export type SettingsCategory = 'general' | 'models' | 'apikeys' | 'tools' | 'mcp' | 'storage' | 'shortcuts' | 'privacy' | 'audit' | 'about' | 'health';

export const SettingsView: React.FC = () => {
  const [activeCategory, setActiveCategory] = useState<SettingsCategory>('general');
  const [searchQuery, setSearchQuery] = useState('');
  const { setView } = useAgentStore();

  const categories = [
    { id: 'general', label: 'General', icon: SettingsIcon },
    { id: 'models', label: 'AI Models', icon: Cpu },
    { id: 'apikeys', label: 'API Keys', icon: Key },
    { id: 'tools', label: 'Tool Permissions', icon: Shield },
    { id: 'audit', label: 'Audit Log', icon: Shield },
    { id: 'mcp', label: 'MCP Servers', icon: Server },
    { id: 'storage', label: 'Memory & Storage', icon: Database },
    { id: 'shortcuts', label: 'Keyboard Shortcuts', icon: Keyboard },
    { id: 'privacy', label: 'Privacy & Security', icon: Shield },
    { id: 'about', label: 'About', icon: Info },
  ] as const;

  return (
    <div className="flex flex-col h-full bg-bg-primary text-text-primary">
      {/* Header */}
      <div className="h-16 border-b border-border-subtle flex items-center px-6 gap-6 bg-bg-secondary shrink-0">
        <button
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
        <div className="flex-1 overflow-y-auto bg-bg-primary relative" id="settings-content-area">
          <div className="max-w-4xl mx-auto py-8 px-8 flex flex-col gap-12 pb-32">
            {/* If querying, we show all sections but filter inside them or dim non-matches. If not, just one. */}
            {(!searchQuery || searchQuery.length > 0) && (
              <>
                {(activeCategory === 'general' || searchQuery) && <GeneralSettings searchQuery={searchQuery} />}
                {(activeCategory === 'models' || searchQuery) && <AIModelsSettings searchQuery={searchQuery} />}
                {(activeCategory === 'apikeys' || searchQuery) && <APIKeysSettings searchQuery={searchQuery} />}
                {(activeCategory === 'tools' || searchQuery) && <ToolPermissionsSettings searchQuery={searchQuery} />}
                {(activeCategory === 'audit' || searchQuery) && <AuditLogSettings searchQuery={searchQuery} />}
                {(activeCategory === 'mcp' || searchQuery) && <MCPServersSettings searchQuery={searchQuery} />}
                {(activeCategory === 'health' || searchQuery) && <HealthDashboardSettings searchQuery={searchQuery} />}
                {(activeCategory === 'storage' || searchQuery) && <MemoryStorageSettings searchQuery={searchQuery} />}
                {(activeCategory === 'shortcuts' || searchQuery) && <KeyboardShortcutsSettings searchQuery={searchQuery} />}

                {/* Minimal stubs for others to satisfy full structure */}
                {(activeCategory === 'privacy' || searchQuery) && <PrivacySettings searchQuery={searchQuery} />}
                {(activeCategory === 'about' || searchQuery) && <AboutSettings searchQuery={searchQuery} />}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

