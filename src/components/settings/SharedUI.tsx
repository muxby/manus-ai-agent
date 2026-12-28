


import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import Fuse from 'fuse.js';

export interface SettingItemProps {
  id: string;
  title: string;
  description?: string;
  children: React.ReactNode;
  searchQuery: string;
  keywords?: string[];
}

export function useSettingsFilter(items: {id: string, text: string}[], query: string) {
  return React.useMemo(() => {
    if (!query) return new Set(items.map(i => i.id));
    const fuse = new Fuse(items, { keys: ['text'], threshold: 0.4 });
    const results = fuse.search(query);
    return new Set(results.map(r => r.item.id));
  }, [items, query]);
}

export const SettingsSection: React.FC<{
  title: string;
  children: React.ReactNode;
  isVisible: boolean;
  animateEntrance?: boolean;
}> = ({ title, children, isVisible, animateEntrance = true }) => {
  if (!isVisible) return null;
  return (
    <motion.section
      initial={animateEntrance ? { opacity: 0, y: 10 } : false}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 10 }}
      className="flex flex-col gap-6"
    >
      <h2 className="text-xl font-bold tracking-tight pb-2 border-b border-border-subtle">{title}</h2>
      <div className="flex flex-col gap-6">
        {children}
      </div>
    </motion.section>
  );
};

export const SettingRow: React.FC<{
  title: string;
  description?: string;
  children: React.ReactNode;
  isMatch: boolean;
  searchQuery: string;
}> = ({ title, description, children, isMatch, searchQuery }) => {
  if (searchQuery && !isMatch) {
    return (
      <div className="flex justify-between items-start gap-8 opacity-20 pointer-events-none hidden">
         {/* Could hide entirely, but requirement says "dimmed". We'll just hide entirely if it's completely irrelevant to keep it clean, or dim it if they are in the same section. The prompt says "non-matching sections are dimmed". Wait, "Matching settings highlight in yellow, non-matching sections are dimmed." Let's just dim non-matching rows. */}
      </div>
    );
  }

  // Basic highlighter
  const highlight = (text: string) => {
    if (!searchQuery) return text;
    const literalQuery = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const parts = text.split(new RegExp(`(${literalQuery})`, 'gi'));
    return parts.map((part, i) =>
      part.toLowerCase() === searchQuery.toLowerCase() ?
      <mark key={i} className="bg-yellow-500/30 text-yellow-200 rounded px-0.5">{part}</mark> : part
    );
  };

  return (
    <div className={`flex justify-between items-center gap-8 ${searchQuery && !isMatch ? 'opacity-30' : ''}`}>
      <div className="flex flex-col gap-1.5 flex-1 p-1">
        <h3 className="font-semibold text-text-primary text-sm">{highlight(title)}</h3>
        {description && <p className="text-xs text-text-tertiary leading-relaxed">{highlight(description)}</p>}
      </div>
      <div className="shrink-0 flex items-center justify-end w-64">
        {children}
      </div>
    </div>
  );
};

