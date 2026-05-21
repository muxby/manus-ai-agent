


import React, { useState } from 'react';
import { motion } from 'motion/react';
import { FileText, Globe, Terminal, Send } from 'lucide-react';
import { useAgentStore } from '../../store/useAgentStore';

export const FirstTaskStep: React.FC<{ onNext: () => void }> = ({ onNext }) => {
  const [taskText, setTaskText] = useState('');
  const { addSession, setCurrentSession } = useAgentStore();

  const tasks = [
    { id: 'pdf', title: 'Summarize a document', icon: FileText, prompt: 'Please read the latest quarterly report PDF and extract the top 3 risks mentioned.' },
    { id: 'research', title: 'Research a topic', icon: Globe, prompt: 'Search the web for the latest news on fusion energy breakthroughs in 2024.' },
    { id: 'code', title: 'Write a script', icon: Terminal, prompt: 'Write and execute a node script that lists all my active processes.' },
  ];

  const handleStartTask = (prompt: string) => {
     // Create a new session with this prompt as the first message
     const sessionId = crypto.randomUUID();
     addSession({
         id: sessionId,
         title: prompt.length > 30 ? prompt.substring(0, 30) + '...' : prompt,
         status: 'running',
         timestamp: Date.now()
     });
     setCurrentSession(sessionId);
     // Note: In real app we would dispatch an event to the orchestrator here.
     onNext();
  };

  return (
    <div className="w-full max-w-4xl mx-auto space-y-8 flex flex-col md:flex-row gap-8">
      <div className="flex-1 space-y-8">
         <div className="space-y-3">
           <h2 className="text-3xl font-bold tracking-tight">Your First Task</h2>
           <p className="text-text-tertiary">Let's see what Manus can do. Pick a suggestion or type your own.</p>
         </div>

         <div className="space-y-4">
            {tasks.map(t => (
               <button
                 key={t.id}
                 onClick={() => setTaskText(t.prompt)}
                 className="w-full p-4 bg-bg-secondary border border-border-subtle hover:border-accent-purple hover:bg-accent-purple/5 transition-all text-left flex items-start gap-4 rounded-2xl group"
               >
                 <div className="bg-bg-tertiary p-3 rounded-xl group-hover:bg-accent-purple/20 transition-colors">
                    <t.icon className="text-text-secondary group-hover:text-accent-purple" size={24} />
                 </div>
                 <div>
                    <h3 className="font-bold text-text-primary">{t.title}</h3>
                    <p className="text-sm text-text-tertiary mt-1">{t.prompt}</p>
                 </div>
               </button>
            ))}
         </div>

         <div className="relative">
            <textarea
               value={taskText}
               onChange={e => setTaskText(e.target.value)}
               placeholder="Or type here: 'Help me plan a trip to Tokyo...'"
               className="w-full h-32 bg-bg-secondary border border-border-subtle rounded-2xl p-4 pr-16 text-text-primary focus:border-accent-purple outline-none resize-none transition-colors"
               onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                     e.preventDefault();
                     if (taskText.trim()) handleStartTask(taskText);
                  }
               }}
            />
            <button
               onClick={() => taskText.trim() && handleStartTask(taskText)}
               disabled={!taskText.trim()}
               className="absolute right-4 bottom-4 w-10 h-10 bg-accent-purple hover:bg-accent-purple/90 disabled:opacity-50 disabled:bg-bg-tertiary text-white rounded-xl flex items-center justify-center transition-colors"
            >
               <Send size={18} />
            </button>
         </div>
      </div>

      <div className="w-[300px] border-l border-border-subtle pl-8 pt-4 hidden md:block">
         <div className="bg-bg-secondary/50 rounded-2xl p-6 border border-border-subtle relative overflow-hidden h-full">
            <div className="absolute top-0 right-0 w-32 h-32 bg-accent-purple/20 blur-3xl rounded-full" />
            <h4 className="text-xs font-bold uppercase tracking-widest text-text-tertiary mb-6 relative z-10">Agent Workflow</h4>

            <div className="space-y-6 relative z-10">
               <motion.div initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.2 }} className="flex gap-3 items-center">
                  <div className="w-6 h-6 rounded-full bg-blue-500/20 flex items-center justify-center text-[10px] text-blue-400 font-bold">1</div>
                  <div className="text-sm">Understand Intent</div>
               </motion.div>
               <div className="w-0.5 h-4 bg-border-subtle ml-3 -my-4" />
               <motion.div initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.4 }} className="flex gap-3 items-center">
                  <div className="w-6 h-6 rounded-full bg-amber-500/20 flex items-center justify-center text-[10px] text-amber-500 font-bold">2</div>
                  <div className="text-sm">Formulate Plan</div>
               </motion.div>
               <div className="w-0.5 h-4 bg-border-subtle ml-3 -my-4" />
               <motion.div initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.6 }} className="flex gap-3 items-center">
                  <div className="w-6 h-6 rounded-full bg-purple-500/20 flex items-center justify-center text-[10px] text-purple-400 font-bold">3</div>
                  <div className="text-sm">Execute Tools</div>
               </motion.div>
               <div className="w-0.5 h-4 bg-border-subtle ml-3 -my-4" />
               <motion.div initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.8 }} className="flex gap-3 items-center">
                  <div className="w-6 h-6 rounded-full bg-emerald-500/20 flex items-center justify-center text-[10px] text-emerald-400 font-bold">4</div>
                  <div className="text-sm">Deliver Result</div>
               </motion.div>
            </div>
         </div>
      </div>
    </div>
  );
};

