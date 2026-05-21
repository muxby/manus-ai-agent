


import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Globe, FolderInput, Terminal, MousePointer2, Info } from 'lucide-react';
import { networkSandbox, filesystemSandbox } from '../../agent-core/security/sandbox';
import { permissionManager } from '../../agent-core/security/permissions';

export const PermissionStep: React.FC<{ onNext: () => void }> = ({ onNext }) => {
  const [perms, setPerms] = useState({
    web: false,
    file: false,
    code: false,
    system: false
  });
  const [roots, setRoots] = useState<string[]>(['/app_data/manus']);

  const toggle = (k: keyof typeof perms) => setPerms(p => ({ ...p, [k]: !p[k] }));

  // In a real app we'd trigger a native folder picker, here we just show a box
  const handleAddFolder = () => {
     setRoots(r => [...r, '/Users/demo/Documents']);
  };

  const handleNext = () => {
    // grant permissions internally for demo
    if (perms.web) {
        permissionManager.addPermission({ id: crypto.randomUUID(), tool_category: 'network:access', granted: true, granted_at: Date.now(), scope: 'always' });
    }
    if (perms.file) {
        permissionManager.addPermission({ id: crypto.randomUUID(), tool_category: 'filesystem:write', granted: true, granted_at: Date.now(), scope: 'always' });
        permissionManager.addPermission({ id: crypto.randomUUID(), tool_category: 'filesystem:read', granted: true, granted_at: Date.now(), scope: 'always' });
        roots.forEach(r => filesystemSandbox.addAllowedRoot(r));
    }
    if (perms.code) {
        permissionManager.addPermission({ id: crypto.randomUUID(), tool_category: 'code:execution', granted: true, granted_at: Date.now(), scope: 'always' });
    }
    if (perms.system) {
        permissionManager.addPermission({ id: crypto.randomUUID(), tool_category: 'system:access', granted: true, granted_at: Date.now(), scope: 'always' });
    }
    onNext();
  };

  return (
    <div className="w-full max-w-3xl mx-auto space-y-8">
      <div className="text-center space-y-3">
        <h2 className="text-3xl font-bold tracking-tight">Set Boundaries</h2>
        <p className="text-text-tertiary">Give Manus the tools it needs, while keeping you safely in control.</p>
      </div>

      <div className="space-y-4">
        {/* Web */}
        <div className="p-4 bg-bg-secondary border border-border-subtle rounded-2xl flex items-start gap-4">
           <div className={`p-3 rounded-xl ${perms.web ? 'bg-blue-500/20 text-blue-400' : 'bg-bg-tertiary text-text-tertiary'}`}>
              <Globe size={24} />
           </div>
           <div className="flex-1">
              <div className="flex items-center justify-between">
                 <h3 className="font-bold text-lg">Web Browsing</h3>
                 <button onClick={() => toggle('web')} className={`w-12 h-6 rounded-full p-1 transition-colors relative ${perms.web ? 'bg-blue-500' : 'bg-bg-tertiary'}`}>
                    <div className={`w-4 h-4 bg-white rounded-full transition-transform ${perms.web ? 'translate-x-6' : 'translate-x-0'}`} />
                 </button>
              </div>
              <p className="text-sm text-text-tertiary mt-1">Search the web, read articles, and interact with web pages.</p>
           </div>
        </div>

        {/* File */}
        <div className="p-4 bg-bg-secondary border border-border-subtle rounded-2xl flex items-start gap-4 flex-col sm:flex-row shadow-sm">
           <div className={`p-3 rounded-xl ${perms.file ? 'bg-amber-500/20 text-amber-500' : 'bg-bg-tertiary text-text-tertiary'}`}>
              <FolderInput size={24} />
           </div>
           <div className="flex-1 w-full">
              <div className="flex items-center justify-between">
                 <h3 className="font-bold text-lg">File Access</h3>
                 <button onClick={() => toggle('file')} className={`w-12 h-6 rounded-full p-1 transition-colors relative ${perms.file ? 'bg-amber-500' : 'bg-bg-tertiary'}`}>
                    <div className={`w-4 h-4 bg-white rounded-full transition-transform ${perms.file ? 'translate-x-6' : 'translate-x-0'}`} />
                 </button>
              </div>
              <p className="text-sm text-text-tertiary mt-1">Read and write files on your local machine.</p>

              <motion.div initial={false} animate={{ height: perms.file ? 'auto' : 0, opacity: perms.file ? 1 : 0 }} className="overflow-hidden">
                 <div className="mt-4 pt-4 border-t border-border-subtle space-y-2">
                    <p className="text-xs font-bold text-text-secondary uppercase tracking-wider">Permitted Folders</p>
                    {roots.map(r => (
                       <div key={r} className="text-xs font-mono bg-bg-primary px-3 py-2 rounded-lg border border-border-subtle">{r}</div>
                    ))}
                    <button onClick={handleAddFolder} className="text-xs text-amber-500 font-medium hover:underline">+ Add Folder</button>
                 </div>
              </motion.div>
           </div>
        </div>

        {/* Code */}
        <div className="p-4 bg-bg-secondary border border-border-subtle rounded-2xl flex items-start gap-4">
           <div className={`p-3 rounded-xl ${perms.code ? 'bg-purple-500/20 text-purple-400' : 'bg-bg-tertiary text-text-tertiary'}`}>
              <Terminal size={24} />
           </div>
           <div className="flex-1">
              <div className="flex items-center justify-between">
                 <h3 className="font-bold text-lg">Code Execution</h3>
                 <button onClick={() => toggle('code')} className={`w-12 h-6 rounded-full p-1 transition-colors relative ${perms.code ? 'bg-purple-500' : 'bg-bg-tertiary'}`}>
                    <div className={`w-4 h-4 bg-white rounded-full transition-transform ${perms.code ? 'translate-x-6' : 'translate-x-0'}`} />
                 </button>
              </div>
              <p className="text-sm text-text-tertiary mt-1">Run Node.js, Python scripts, and shell commands in a sandbox.</p>
           </div>
        </div>

        {/* System */}
        <div className="p-4 bg-bg-secondary border border-border-subtle rounded-2xl flex items-start gap-4">
           <div className={`p-3 rounded-xl ${perms.system ? 'bg-emerald-500/20 text-emerald-400' : 'bg-bg-tertiary text-text-tertiary'}`}>
              <MousePointer2 size={24} />
           </div>
           <div className="flex-1">
              <div className="flex items-center justify-between">
                 <h3 className="font-bold text-lg">System Control</h3>
                 <button onClick={() => toggle('system')} className={`w-12 h-6 rounded-full p-1 transition-colors relative ${perms.system ? 'bg-emerald-500' : 'bg-bg-tertiary'}`}>
                    <div className={`w-4 h-4 bg-white rounded-full transition-transform ${perms.system ? 'translate-x-6' : 'translate-x-0'}`} />
                 </button>
              </div>
              <p className="text-sm text-text-tertiary mt-1">Take screenshots and control your mouse/keyboard.</p>
           </div>
        </div>

      </div>

      <div className="flex justify-between items-center pt-4">
         <div className="flex items-center gap-2 text-xs text-text-tertiary">
            <Info size={14} /> You can change these anytime in Settings.
         </div>
         <button onClick={handleNext} className="px-6 py-2 bg-white text-black font-bold rounded-lg hover:bg-gray-200 transition-colors">
            Continue
         </button>
      </div>

    </div>
  );
};

