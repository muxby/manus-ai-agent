


import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Package, Download, Code, Trash2, Settings2, Upload, Box, ArrowLeft } from 'lucide-react';
import { useAgentStore } from '../../store/useAgentStore';
// import Form from '@rjsf/core';
// import validator from '@rjsf/validator-ajv8';

type Tab = 'installed' | 'marketplace' | 'develop';

export const PluginManagerView: React.FC = () => {
  const [activeTab, setActiveTab] = useState<Tab>('installed');
  const { setView } = useAgentStore();

  return (
    <div className="flex flex-col h-full bg-bg-primary text-text-primary">
      {/* Header */}
      <div className="h-16 border-b border-border-subtle flex items-center px-6 gap-6 bg-bg-secondary shrink-0">
        <button
          onClick={() => setView('workspace')}
          className="p-2 hover:bg-bg-tertiary rounded-lg transition-colors text-text-tertiary hover:text-text-primary -ml-2"
          title="Back to workspace"
        >
          <ArrowLeft size={18} />
        </button>
        <h1 className="text-lg font-bold flex items-center gap-2">
           <Package className="text-accent-purple" size={20} />
           Plugin Manager
        </h1>
        <div className="flex bg-bg-tertiary p-1 rounded-lg border border-border-subtle ml-8">
          {(['installed', 'marketplace', 'develop'] as Tab[]).map(t => (
            <button
              key={t}
              onClick={() => setActiveTab(t)}
              className={`flex-1 flex items-center justify-center gap-2 py-1.5 px-4 rounded-md text-sm font-semibold capitalize transition-all ${activeTab === t ? 'bg-bg-primary shadow-sm text-text-primary' : 'text-text-tertiary hover:text-text-secondary'}`}
            >
              {t === 'installed' && <Box size={14} />}
              {t === 'marketplace' && <Download size={14} />}
              {t === 'develop' && <Code size={14} />}
              {t}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-8 relative">
        <AnimatePresence mode="wait">
          {activeTab === 'installed' && (
            <motion.div key="installed" initial={{opacity:0, y:10}} animate={{opacity:1, y:0}} exit={{opacity:0, y:-10}} className="max-w-4xl mx-auto flex flex-col gap-6">
               <InstalledPluginsTab />
            </motion.div>
          )}
          {activeTab === 'marketplace' && (
            <motion.div key="marketplace" initial={{opacity:0, y:10}} animate={{opacity:1, y:0}} exit={{opacity:0, y:-10}} className="max-w-5xl mx-auto flex flex-col gap-6">
               <MarketplaceTab />
            </motion.div>
          )}
          {activeTab === 'develop' && (
             <motion.div key="develop" initial={{opacity:0, y:10}} animate={{opacity:1, y:0}} exit={{opacity:0, y:-10}} className="max-w-3xl mx-auto flex flex-col gap-6">
               <DevelopTab />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};

const InstalledPluginsTab: React.FC = () => {
   const [plugins] = useState([
      { id: 'manus.github', name: 'GitHub Integration', version: '1.2.0', enabled: true, desc: 'Manage repositories, issues, and PRs directly from the agent.' },
      { id: 'manus.figma', name: 'Figma Inspector', version: '0.9.1', enabled: false, desc: 'Extract colors, typography, and assets from Figma URLs.' },
   ]);
   const [selected, setSelected] = useState(plugins[0].id);

   return (
     <div className="flex gap-6 h-[600px]">
        <div className="w-64 flex flex-col gap-2 shrink-0">
           {plugins.map(p => (
             <button
               key={p.id}
               onClick={() => setSelected(p.id)}
               className={`text-left p-3 rounded-xl border flex flex-col gap-1 transition-all ${selected === p.id ? 'bg-bg-secondary border-accent-purple shadow-sm' : 'bg-transparent border-transparent hover:bg-bg-tertiary'}`}
             >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm">{p.name}</span>
                  <div className={`w-2 h-2 rounded-full ${p.enabled ? 'bg-accent-teal' : 'bg-text-tertiary'}`} />
                </div>
                <span className="text-xs text-text-tertiary font-mono">{p.version}</span>
             </button>
           ))}
        </div>
        <div className="flex-1 bg-bg-secondary border border-border-subtle rounded-xl p-6 flex flex-col">
           {plugins.map(p => selected === p.id && (
             <div key={p.id} className="flex flex-col h-full animate-in fade-in zoom-in-95 duration-200">
                <div className="flex justify-between items-start mb-6">
                   <div>
                     <h2 className="text-2xl font-bold">{p.name}</h2>
                     <p className="text-text-tertiary font-mono text-xs mt-1">{p.id} • v{p.version}</p>
                   </div>
                   <div className="flex gap-2">
                      <button className="p-2 border border-border-subtle hover:bg-bg-tertiary rounded-lg text-text-secondary transition-colors" title="Configure">
                         <Settings2 size={16} />
                      </button>
                      <button className="p-2 border border-red-500/20 hover:bg-red-500/10 text-red-500 rounded-lg transition-colors" title="Uninstall">
                         <Trash2 size={16} />
                      </button>
                   </div>
                </div>

                <p className="text-sm text-text-secondary leading-relaxed mb-6">
                   {p.desc}
                </p>

                <div className="mt-auto">
                   {/* Configuration Form Stub */}
                </div>
             </div>
           ))}
        </div>
     </div>
   );
};

const MarketplaceTab: React.FC = () => {
   const marketplace = [
     { id: 'com.auth0', name: 'Auth0 Manager', author: 'auth0-labs', desc: 'Securely manage users and roles via M2M connection.', downloads: 1240 },
     { id: 'dev.linear', name: 'Linear Tracker', author: 'linear', desc: 'Create and update Linear issues directly from context.', downloads: 8520 },
     { id: 'com.stripe', name: 'Stripe Billing', author: 'finance-agents', desc: 'Read-only access to subscriptions and invoices.', downloads: 310 },
   ];

   return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
         {marketplace.map(p => (
            <div key={p.id} className="bg-bg-secondary border border-border-subtle rounded-xl p-5 flex flex-col hover:border-accent-purple/40 transition-colors">
               <div className="flex items-center gap-3 mb-3">
                  <div className="w-10 h-10 bg-bg-tertiary rounded-lg flex items-center justify-center shrink-0">
                     <Package size={20} className="text-accent-teal" />
                  </div>
                  <div>
                    <h3 className="font-bold text-sm">{p.name}</h3>
                    <p className="text-xs text-text-tertiary font-mono">{p.author}</p>
                  </div>
               </div>
               <p className="text-xs text-text-secondary mb-4 flex-1">{p.desc}</p>
               <div className="flex items-center justify-between mt-auto pt-4 border-t border-border-subtle/50">
                  <span className="text-[10px] text-text-tertiary">{p.downloads.toLocaleString()} SDK downloads</span>
                  <button className="bg-accent-purple hover:bg-accent-purple/90 text-white font-semibold py-1.5 px-3 rounded text-xs transition-colors shadow-sm">
                    Install
                  </button>
               </div>
            </div>
         ))}
      </div>
   );
};

const DevelopTab: React.FC = () => {
   return (
     <div className="bg-bg-secondary border border-border-subtle rounded-xl p-8 flex flex-col gap-6">
        <div>
           <h2 className="text-lg font-bold">Developer Tools</h2>
           <p className="text-sm text-text-tertiary mt-1">Sideload unpacked plugins for testing and development. See documentation for the Manifest schema.</p>
        </div>

        <div className="p-6 border border-dashed border-border-subtle rounded-xl flex flex-col items-center justify-center text-center gap-4 hover:bg-bg-tertiary/50 transition-colors">
           <Upload size={32} className="text-text-tertiary" />
           <div>
              <button className="bg-text-primary text-bg-primary font-bold py-2 px-5 rounded-lg text-sm shadow-md hover:scale-105 transition-transform">
                Load Unpacked Plugin...
              </button>
              <p className="text-xs text-text-tertiary mt-2">Select the folder containing package.json / manifest.json</p>
           </div>
        </div>

        <div className="bg-bg-tertiary p-4 rounded-lg flex items-center justify-between">
           <div>
             <h4 className="font-bold text-sm">Live Hot Reloading</h4>
             <p className="text-xs text-text-tertiary">Automatically reload local plugins when files change</p>
           </div>
           <button className="w-10 h-5 rounded-full bg-accent-teal/80 p-0.5 relative">
              <div className="w-4 h-4 rounded-full bg-white translate-x-5 shadow-sm" />
           </button>
        </div>
     </div>
   );
};
