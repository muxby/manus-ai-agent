
import React, { useState, useMemo, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  BookMarked, Search, Plus, X, Star, Clock, Tag, Copy, Check, Trash2,
  Pin, Sparkles, MessageSquare
} from 'lucide-react';

export interface SavedPrompt {
  id: string;
  title: string;
  content: string;
  tags: string[];
  isFavorite: boolean;
  isPinned: boolean;
  usageCount: number;
  createdAt: number;
  lastUsed: number;
}

interface PromptLibraryProps {
  onSelectPrompt?: (prompt: SavedPrompt) => void;
  onClose?: () => void;
}

const DEFAULT_PROMPTS: SavedPrompt[] = [
  {
    id: '1',
    title: 'Explain like I\'m 5',
    content: 'Explain the following concept in simple terms that a child could understand. Use analogies and avoid jargon.',
    tags: ['explanation', 'simple'],
    isFavorite: true,
    isPinned: true,
    usageCount: 12,
    createdAt: Date.now() - 86400000 * 5,
    lastUsed: Date.now() - 3600000,
  },
  {
    id: '2',
    title: 'Code Review Checklist',
    content: 'Please review this code focusing on: 1) Security vulnerabilities 2) Performance bottlenecks 3) Code readability 4) Best practices 5) Error handling. Provide specific line-by-line feedback.',
    tags: ['code', 'review'],
    isFavorite: true,
    isPinned: false,
    usageCount: 8,
    createdAt: Date.now() - 86400000 * 3,
    lastUsed: Date.now() - 86400000,
  },
  {
    id: '3',
    title: 'Refactor Suggestion',
    content: 'Analyze this code and suggest refactoring improvements. Focus on: design patterns, SOLID principles, reducing complexity, and improving testability.',
    tags: ['refactoring', 'code'],
    isFavorite: false,
    isPinned: true,
    usageCount: 5,
    createdAt: Date.now() - 86400000 * 2,
    lastUsed: Date.now() - 172800000,
  },
  {
    id: '4',
    title: 'Bug Analysis',
    content: 'I have a bug with the following symptoms. Help me identify the root cause using systematic debugging approach. Consider edge cases, race conditions, and common pitfalls.',
    tags: ['debugging', 'analysis'],
    isFavorite: false,
    isPinned: false,
    usageCount: 3,
    createdAt: Date.now() - 86400000,
    lastUsed: Date.now() - 86400000 * 2,
  },
  {
    id: '5',
    title: 'Documentation Generator',
    content: 'Generate comprehensive documentation for the following code. Include: description, parameters, return values, examples, and any important notes.',
    tags: ['documentation', 'writing'],
    isFavorite: true,
    isPinned: false,
    usageCount: 6,
    createdAt: Date.now() - 86400000 * 4,
    lastUsed: Date.now() - 43200000,
  },
  {
    id: '6',
    title: 'Test Case Generator',
    content: 'Generate comprehensive test cases for the following function/component. Include: happy path, edge cases, error cases, and boundary conditions.',
    tags: ['testing', 'code'],
    isFavorite: false,
    isPinned: false,
    usageCount: 4,
    createdAt: Date.now() - 86400000 * 6,
    lastUsed: Date.now() - 86400000 * 3,
  },
];

const PROMPT_LIBRARY_STORAGE_KEY = 'manus-prompt-library';

export const PromptLibrary: React.FC<PromptLibraryProps> = ({
  onSelectPrompt,
  onClose,
}) => {
  const [prompts, setPrompts] = useState<SavedPrompt[]>(() => {
    try {
      const stored = window.localStorage.getItem(PROMPT_LIBRARY_STORAGE_KEY);
      if (!stored) return DEFAULT_PROMPTS;

      const parsed = JSON.parse(stored);
      if (!Array.isArray(parsed)) return DEFAULT_PROMPTS;
      return parsed.filter((prompt): prompt is SavedPrompt =>
        typeof prompt?.id === 'string' &&
        typeof prompt?.title === 'string' &&
        typeof prompt?.content === 'string' &&
        Array.isArray(prompt?.tags)
      );
    } catch {
      return DEFAULT_PROMPTS;
    }
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'favorites' | 'pinned'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newPrompt, setNewPrompt] = useState({ title: '', content: '', tags: '' });

  const filteredPrompts = useMemo(() => {
    let filtered = prompts;

    if (filter === 'favorites') filtered = filtered.filter(p => p.isFavorite);
    if (filter === 'pinned') filtered = filtered.filter(p => p.isPinned);

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      filtered = filtered.filter(p =>
        p.title.toLowerCase().includes(q) ||
        p.content.toLowerCase().includes(q) ||
        p.tags.some(t => t.toLowerCase().includes(q))
      );
    }

    return filtered.sort((a, b) => {
      if (a.isPinned && !b.isPinned) return -1;
      if (!a.isPinned && b.isPinned) return 1;
      return b.lastUsed - a.lastUsed;
    });
  }, [prompts, filter, searchQuery]);

  const allTags = useMemo(() =>
    [...new Set(prompts.flatMap(p => p.tags))].sort(),
    [prompts]
  );

  useEffect(() => {
    window.localStorage.setItem(PROMPT_LIBRARY_STORAGE_KEY, JSON.stringify(prompts));
  }, [prompts]);

  const toggleFavorite = (id: string) => {
    setPrompts(prev => prev.map(p =>
      p.id === id ? { ...p, isFavorite: !p.isFavorite } : p
    ));
  };

  const togglePin = (id: string) => {
    setPrompts(prev => prev.map(p =>
      p.id === id ? { ...p, isPinned: !p.isPinned } : p
    ));
  };

  const deletePrompt = (id: string) => {
    setPrompts(prev => prev.filter(p => p.id !== id));
  };

  const copyToClipboard = async (prompt: SavedPrompt) => {
    try {
      await navigator.clipboard.writeText(prompt.content);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = prompt.content;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopiedId(prompt.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleAddPrompt = () => {
    if (!newPrompt.title.trim() || !newPrompt.content.trim()) return;

    const prompt: SavedPrompt = {
      id: `prompt_${Date.now()}`,
      title: newPrompt.title.trim(),
      content: newPrompt.content.trim(),
      tags: newPrompt.tags.split(',').map(t => t.trim()).filter(Boolean),
      isFavorite: false,
      isPinned: false,
      usageCount: 0,
      createdAt: Date.now(),
      lastUsed: Date.now(),
    };

    setPrompts(prev => [prompt, ...prev]);
    setNewPrompt({ title: '', content: '', tags: '' });
    setShowAddForm(false);
  };

  const handleSelect = (prompt: SavedPrompt) => {
    setPrompts(prev => prev.map(p =>
      p.id === prompt.id ? { ...p, usageCount: p.usageCount + 1, lastUsed: Date.now() } : p
    ));
    onSelectPrompt?.(prompt);
  };

  return (
    <div className="h-full flex flex-col bg-bg-primary text-text-primary">
      {/* Header */}
      <div className="h-14 border-b border-border-subtle flex items-center justify-between px-6 bg-bg-secondary/50 shrink-0">
        <div className="flex items-center gap-3">
          <BookMarked size={18} className="text-accent-purple" />
          <h2 className="text-sm font-bold">Prompt Library</h2>
          <span className="text-[10px] text-text-tertiary bg-bg-tertiary px-2 py-0.5 rounded-full">
            {prompts.length} prompts
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowAddForm(!showAddForm)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-accent-purple text-white rounded-lg text-xs font-medium hover:bg-accent-purple/90 transition-all"
          >
            <Plus size={14} />
            Add
          </button>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden">
        {/* Sidebar */}
        <div className="w-48 border-r border-border-subtle bg-bg-secondary/30 p-4 flex flex-col gap-1 shrink-0">
          <button
            onClick={() => setFilter('all')}
            className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-all ${filter === 'all' ? 'bg-accent-purple text-white' : 'text-text-tertiary hover:bg-bg-tertiary hover:text-text-secondary'}`}
          >
            <MessageSquare size={14} />
            All Prompts
          </button>
          <button
            onClick={() => setFilter('favorites')}
            className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-all ${filter === 'favorites' ? 'bg-accent-purple text-white' : 'text-text-tertiary hover:bg-bg-tertiary hover:text-text-secondary'}`}
          >
            <Star size={14} />
            Favorites
          </button>
          <button
            onClick={() => setFilter('pinned')}
            className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-all ${filter === 'pinned' ? 'bg-accent-purple text-white' : 'text-text-tertiary hover:bg-bg-tertiary hover:text-text-secondary'}`}
          >
            <Pin size={14} />
            Pinned
          </button>

          <div className="mt-4 pt-4 border-t border-border-subtle">
            <div className="text-[10px] text-text-tertiary uppercase tracking-wider font-medium px-3 mb-2">Tags</div>
            <div className="flex flex-wrap gap-1 px-3">
              {allTags.map(tag => (
                <button
                  key={tag}
                  onClick={() => setSearchQuery(prev => prev === tag ? '' : tag)}
                  className={`px-2 py-0.5 text-[10px] rounded-full border transition-all ${
                    searchQuery === tag
                      ? 'bg-accent-purple/20 text-accent-purple border-accent-purple/30'
                      : 'bg-bg-tertiary text-text-tertiary border-border-subtle hover:text-text-secondary'
                  }`}
                >
                  {tag}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6">
          {/* Search */}
          <div className="relative mb-4">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary" size={14} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search prompts..."
              className="w-full bg-bg-tertiary border border-border-subtle focus:border-accent-purple/40 outline-none rounded-lg py-2 pl-9 pr-4 text-sm text-text-primary transition-all"
            />
          </div>

          {/* Add Form */}
          <AnimatePresence>
            {showAddForm && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="mb-4 bg-bg-tertiary border border-border-subtle rounded-xl p-4"
              >
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-xs font-semibold">New Prompt</h3>
                  <button onClick={() => setShowAddForm(false)} className="p-1 hover:bg-hover-overlay rounded">
                    <X size={14} className="text-text-tertiary" />
                  </button>
                </div>
                <input
                  value={newPrompt.title}
                  onChange={(e) => setNewPrompt(prev => ({ ...prev, title: e.target.value }))}
                  placeholder="Prompt title..."
                  className="w-full bg-bg-secondary border border-border-subtle focus:border-accent-purple/40 outline-none rounded-lg px-3 py-2 text-sm text-text-primary mb-2"
                />
                <textarea
                  value={newPrompt.content}
                  onChange={(e) => setNewPrompt(prev => ({ ...prev, content: e.target.value }))}
                  placeholder="Prompt content..."
                  className="w-full bg-bg-secondary border border-border-subtle focus:border-accent-purple/40 outline-none rounded-lg px-3 py-2 text-sm text-text-primary h-24 resize-none mb-2"
                />
                <input
                  value={newPrompt.tags}
                  onChange={(e) => setNewPrompt(prev => ({ ...prev, tags: e.target.value }))}
                  placeholder="Tags (comma separated)..."
                  className="w-full bg-bg-secondary border border-border-subtle focus:border-accent-purple/40 outline-none rounded-lg px-3 py-2 text-sm text-text-primary mb-3"
                />
                <button
                  onClick={handleAddPrompt}
                  disabled={!newPrompt.title.trim() || !newPrompt.content.trim()}
                  className="px-4 py-2 bg-accent-purple text-white rounded-lg text-xs font-medium hover:bg-accent-purple/90 disabled:opacity-50 transition-all"
                >
                  Save Prompt
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Prompts List */}
          <div className="space-y-2">
            {filteredPrompts.map((prompt, index) => (
              <motion.div
                key={prompt.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.05 }}
                onClick={() => handleSelect(prompt)}
                className="group bg-bg-tertiary/30 border border-border-subtle hover:border-accent-purple/30 rounded-xl p-4 cursor-pointer transition-all hover:bg-bg-tertiary/50"
              >
                <div className="flex items-start justify-between mb-2">
                  <div className="flex items-center gap-2">
                    {prompt.isPinned && <Pin size={12} className="text-accent-purple shrink-0" />}
                    <h3 className="text-sm font-semibold text-text-primary group-hover:text-accent-purple transition-colors">
                      {prompt.title}
                    </h3>
                  </div>
                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      onClick={(e) => { e.stopPropagation(); togglePin(prompt.id); }}
                      className={`p-1.5 rounded-lg transition-all ${prompt.isPinned ? 'text-accent-purple bg-accent-purple/10' : 'text-text-tertiary hover:bg-bg-tertiary'}`}
                    >
                      <Pin size={12} />
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); toggleFavorite(prompt.id); }}
                      className={`p-1.5 rounded-lg transition-all ${prompt.isFavorite ? 'text-amber-400 bg-amber-400/10' : 'text-text-tertiary hover:bg-bg-tertiary'}`}
                    >
                      <Star size={12} />
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); copyToClipboard(prompt); }}
                      className="p-1.5 text-text-tertiary hover:bg-bg-tertiary rounded-lg transition-all"
                    >
                      {copiedId === prompt.id ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); deletePrompt(prompt.id); }}
                      className="p-1.5 text-text-tertiary hover:text-red-400 hover:bg-red-400/10 rounded-lg transition-all"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                <p className="text-xs text-text-tertiary line-clamp-2 mb-2">{prompt.content}</p>

                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {prompt.tags.map(tag => (
                      <span key={tag} className="flex items-center gap-1 px-1.5 py-0.5 bg-bg-secondary rounded text-[10px] text-text-tertiary">
                        <Tag size={8} />
                        {tag}
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-3 text-[10px] text-text-tertiary">
                    <span className="flex items-center gap-1">
                      <Clock size={10} />
                      {prompt.usageCount} uses
                    </span>
                  </div>
                </div>
              </motion.div>
            ))}

            {filteredPrompts.length === 0 && (
              <div className="text-center py-12 text-text-tertiary">
                <Sparkles size={32} className="mx-auto mb-3 opacity-30" />
                <p className="text-sm">No prompts found</p>
                <p className="text-xs mt-1 opacity-60">Try adjusting your search or filters</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default PromptLibrary;
