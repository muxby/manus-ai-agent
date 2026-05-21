


import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { ChevronRight, Globe, FileCode2, Files, Search } from 'lucide-react';

export const WelcomeStep: React.FC<{ onNext: () => void }> = ({ onNext }) => {
  const [activeMockup, setActiveMockup] = useState(0);

  const mockups = [
    { title: "Browse the web", icon: Globe, highlight: "bg-blue-500/20 text-blue-400" },
    { title: "Write and run code", icon: FileCode2, highlight: "bg-purple-500/20 text-purple-400" },
    { title: "Manage your files", icon: Files, highlight: "bg-amber-500/20 text-amber-400" },
    { title: "Research and report", icon: Search, highlight: "bg-emerald-500/20 text-emerald-400" },
  ];

  useEffect(() => {
    const timer = setInterval(() => {
      setActiveMockup((prev) => (prev + 1) % mockups.length);
    }, 3000);
    return () => clearInterval(timer);
  }, [mockups.length]);

  return (
    <div className="flex flex-col items-center text-center space-y-12">
      <div className="flex justify-center items-center">
        <svg width="80" height="80" viewBox="0 0 100 100" className="drop-shadow-[0_0_15px_rgba(168,85,247,0.5)]">
          <motion.path
            d="M50 10 L85 30 L85 70 L50 90 L15 70 L15 30 Z"
            fill="none"
            stroke="#A855F7"
            strokeWidth="4"
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 1 }}
            transition={{ duration: 2, ease: "easeInOut" }}
          />
          <motion.path
            d="M50 30 L65 40 L65 60 L50 70 L35 60 L35 40 Z"
            fill="#A855F7"
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ delay: 1, duration: 0.8, type: "spring" }}
            style={{ transformOrigin: 'center' }}
          />
        </svg>
      </div>

      <div className="space-y-4">
        <motion.h1
          className="text-5xl font-black tracking-tight"
          initial={{ y: 20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ delay: 0.5 }}
        >
          Your AI agent for <span className="bg-gradient-to-r from-accent-purple to-accent-teal bg-clip-text text-transparent">everything</span>
        </motion.h1>
        <motion.p
          className="text-lg text-text-tertiary max-w-lg mx-auto"
          initial={{ y: 20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ delay: 0.7 }}
        >
          Manus doesn't just chat. It interacts with your web browser, file system, tools, and code to get actual work done.
        </motion.p>
      </div>

      <motion.button
        onClick={onNext}
        className="group relative px-8 py-4 bg-white text-black font-bold rounded-full overflow-hidden hover:scale-105 transition-transform"
        initial={{ y: 20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ delay: 1 }}
      >
        <span className="relative z-10 flex items-center gap-2">
          Get Started <ChevronRight size={20} className="group-hover:translate-x-1 transition-transform" />
        </span>
        <div className="absolute inset-0 bg-gradient-to-r from-gray-200 to-gray-300 opacity-0 group-hover:opacity-100 transition-opacity" />
      </motion.button>

      <motion.div
        className="pt-12 w-full max-w-4xl grid grid-cols-4 gap-4"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 1.5, duration: 1 }}
      >
        {mockups.map((m, i) => {
          const Icon = m.icon;
          const isActive = i === activeMockup;
          return (
            <div
              key={i}
              className={`p-6 rounded-2xl border transition-all duration-500 flex flex-col items-center gap-3 text-center ${
                isActive
                  ? 'border-border-subtle bg-bg-secondary scale-105 shadow-xl'
                  : 'border-transparent bg-transparent opacity-50 scale-95 grayscale'
              }`}
            >
              <div className={`p-4 rounded-xl ${m.highlight}`}>
                <Icon size={32} />
              </div>
              <h3 className="font-semibold text-sm">{m.title}</h3>
            </div>
          );
        })}
      </motion.div>
    </div>
  );
};

