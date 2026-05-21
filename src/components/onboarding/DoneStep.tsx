


import React from 'react';
import { motion } from 'motion/react';
import { CheckCircle2, ChevronRight } from 'lucide-react';
import { permissionManager } from '../../agent-core/security/permissions';

export const DoneStep: React.FC<{ onFinish: () => void }> = ({ onFinish }) => {

  // Custom Confetti: we render 50 small spans with randomized custom CSS vars
  // which will be handled in the main style file.
  const confetti = Array.from({ length: 50 }).map((_, i) => (
    <span
       key={i}
       className="confetti-piece"
       style={{
         '--x': `${Math.random() * 100}%`,
         '--y': `-${Math.random() * 20 + 10}vh`,
         '--delay': `${Math.random() * 2}s`,
         '--duration': `${Math.random() * 2 + 2}s`,
         '--color': ['#A855F7', '#2DD4BF', '#F59E0B', '#F43F5E', '#3B82F6'][Math.floor(Math.random() * 5)]
       } as React.CSSProperties}
    />
  ));

  const perms = permissionManager.getPermissions();
  const hasCloud = true; // In real app, we check if key exists
  const hasLocal = true; // In real app, we check if local check passed
  const hasFs = perms.some(p => p.tool_category === 'filesystem:write' && p.granted);
  const hasWeb = perms.some(p => p.tool_category === 'network:access' && p.granted);

  return (
    <div className="flex flex-col items-center text-center space-y-12 relative">
      <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
         {confetti}
      </div>

      <motion.div
         initial={{ scale: 0 }}
         animate={{ scale: 1 }}
         transition={{ type: 'spring', damping: 10, bounce: 0.6 }}
         className="w-32 h-32 rounded-full bg-accent-teal/20 flex items-center justify-center text-accent-teal relative z-10"
      >
         <CheckCircle2 size={64} />
      </motion.div>

      <div className="space-y-4 relative z-10">
        <motion.h2
          className="text-4xl font-black tracking-tight"
          initial={{ y: 20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ delay: 0.3 }}
        >
          You're all set!
        </motion.h2>
        <motion.p
          className="text-lg text-text-tertiary max-w-sm mx-auto"
          initial={{ y: 20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ delay: 0.5 }}
        >
          Manus is ready to act as your intelligent operating system.
        </motion.p>
      </div>

      <motion.div
        className="text-sm bg-bg-secondary border border-border-subtle rounded-2xl p-6 text-left w-full max-w-sm space-y-3 relative z-10"
        initial={{ y: 20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ delay: 0.7 }}
      >
         <h4 className="font-bold text-text-secondary uppercase tracking-widest text-[10px] mb-4">Configuration Summary</h4>

         <div className="flex items-center gap-3">
            <CheckCircle2 size={16} className="text-accent-teal flex-shrink-0" />
            <span>AI Brain: {hasCloud && hasLocal ? 'Cloud + Local' : hasCloud ? 'Cloud connected' : 'Local models'}</span>
         </div>
         <div className="flex items-center gap-3">
            {hasWeb ? <CheckCircle2 size={16} className="text-accent-teal flex-shrink-0" /> : <div className="w-4 h-4 rounded-full border border-border-subtle flex-shrink-0" />}
            <span className={hasWeb ? 'text-text-primary' : 'text-text-tertiary'}>Web Browsing {hasWeb ? 'enabled' : 'disabled'}</span>
         </div>
         <div className="flex items-center gap-3">
            {hasFs ? <CheckCircle2 size={16} className="text-accent-teal flex-shrink-0" /> : <div className="w-4 h-4 rounded-full border border-border-subtle flex-shrink-0" />}
            <span className={hasFs ? 'text-text-primary' : 'text-text-tertiary'}>File System Access {hasFs ? 'granted' : 'restricted'}</span>
         </div>
      </motion.div>


      <motion.button
        onClick={onFinish}
        className="group relative px-8 py-4 bg-white text-black font-bold rounded-full overflow-hidden hover:scale-105 transition-transform z-10"
        initial={{ y: 20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ delay: 1 }}
      >
        <span className="relative z-10 flex items-center gap-2">
          Start Using Manus <ChevronRight size={20} className="group-hover:translate-x-1 transition-transform" />
        </span>
        <div className="absolute inset-0 bg-gradient-to-r from-gray-200 to-gray-300 opacity-0 group-hover:opacity-100 transition-opacity" />
      </motion.button>

    </div>
  );
};

