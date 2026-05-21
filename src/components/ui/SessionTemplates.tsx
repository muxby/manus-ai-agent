
import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { LayoutTemplate, Plus, X, Sparkles, Code, FileText, Search, Globe, Bug, Terminal, BookOpen, Wand2 } from 'lucide-react';
import { useAgentStore } from '../../store/useAgentStore';

export interface SessionTemplate {
  id: string;
  name: string;
  description: string;
  icon: typeof Code;
  color: string;
  prompt: string;
  category: string;
}

const DEFAULT_TEMPLATES: SessionTemplate[] = [
  {
    id: 'code-review',
    name: 'Code Review',
    description: 'Review code for bugs, performance, and best practices',
    icon: Code,
    color: 'text-blue-400 bg-blue-400/10 border-blue-400/20',
    prompt: 'Please review the following code for potential bugs, performance issues, and adherence to best practices. Provide specific recommendations for improvement.',
    category: 'Development',
  },
  {
    id: 'debug',
    name: 'Debug Helper',
    description: 'Help diagnose and fix bugs in your code',
    icon: Bug,
    color: 'text-red-400 bg-red-400/10 border-red-400/20',
    prompt: 'I need help debugging this issue. Please analyze the error and provide step-by-step guidance to identify and fix the root cause.',
    category: 'Development',
  },
  {
    id: 'research',
    name: 'Deep Research',
    description: 'Conduct thorough research on any topic',
    icon: Search,
    color: 'text-accent-purple bg-accent-purple/10 border-accent-purple/20',
    prompt: 'Please conduct thorough research on the following topic. Provide a comprehensive analysis with sources, key findings, and actionable insights.',
    category: 'Research',
  },
  {
    id: 'writing',
    name: 'Content Writing',
    description: 'Write blog posts, docs, or any content',
    icon: FileText,
    color: 'text-emerald-400 bg-emerald-400/10 border-emerald-400/20',
    prompt: 'Please help me write high-quality content about the following topic. Make it engaging, informative, and well-structured.',
    category: 'Writing',
  },
  {
    id: 'web-analysis',
    name: 'Web Analysis',
    description: 'Analyze websites and extract insights',
    icon: Globe,
    color: 'text-cyan-400 bg-cyan-400/10 border-cyan-400/20',
    prompt: 'Please analyze the following website/page and extract key information, structure, and insights. Summarize the main points.',
    category: 'Analysis',
  },
  {
    id: 'terminal',
    name: 'CLI Assistant',
    description: 'Get help with command-line tasks',
    icon: Terminal,
    color: 'text-amber-400 bg-amber-400/10 border-amber-400/20',
    prompt: 'I need help with a command-line task. Please provide the appropriate commands with explanations of what each does.',
    category: 'Development',
  },
  {
    id: 'documentation',
    name: 'Documentation',
    description: 'Generate or improve documentation',
    icon: BookOpen,
    color: 'text-violet-400 bg-violet-400/10 border-violet-400/20',
    prompt: 'Please help create comprehensive documentation for the following. Include clear explanations, examples, and structured sections.',
    category: 'Writing',
  },
  {
    id: 'refactor',
    name: 'Refactor Code',
    description: 'Improve code quality and structure',
    icon: Wand2,
    color: 'text-teal-400 bg-teal-400/10 border-teal-400/20',
    prompt: 'Please refactor the following code to improve its quality, readability, and maintainability while preserving functionality.',
    category: 'Development',
  },
];

interface SessionTemplatesProps {
  onSelect?: (template: SessionTemplate) => void;
  onCustomPrompt?: (prompt: string) => void;
  onClose?: () => void;
}

export const SessionTemplates: React.FC<SessionTemplatesProps> = ({
  onSelect,
  onCustomPrompt,
  onClose,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [customPrompt, setCustomPrompt] = useState('');
  const [showCustom, setShowCustom] = useState(false);
  const { addSession, setCurrentSession, setView } = useAgentStore();

  const categories = ['All', ...new Set(DEFAULT_TEMPLATES.map(t => t.category))];

  const filteredTemplates = selectedCategory === 'All'
    ? DEFAULT_TEMPLATES
    : DEFAULT_TEMPLATES.filter(t => t.category === selectedCategory);

  const handleSelectTemplate = (template: SessionTemplate) => {
    const id = `session_${Date.now()}`;
    addSession({
      id,
      title: template.name,
      status: 'idle',
      timestamp: Date.now(),
      tags: [template.category],
    });
    setCurrentSession(id);
    setView('workspace');
    onSelect?.(template);
    onClose?.();
  };

  const handleCustomStart = () => {
    if (!customPrompt.trim()) return;
    const id = `session_${Date.now()}`;
    addSession({
      id,
      title: 'Custom Task',
      status: 'idle',
      timestamp: Date.now(),
    });
    setCurrentSession(id);
    setView('workspace');
    onCustomPrompt?.(customPrompt.trim());
    onClose?.();
  };

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95 }}
      className="bg-bg-secondary border border-border-subtle rounded-2xl shadow-2xl w-[600px] max-h-[80vh] flex flex-col overflow-hidden"
    >
      {/* Header */}
      <div className="p-6 border-b border-border-subtle">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-accent-purple/10 border border-accent-purple/20 flex items-center justify-center">
              <LayoutTemplate size={20} className="text-accent-purple" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-text-primary">Session Templates</h2>
              <p className="text-xs text-text-tertiary">Choose a starting point for your session</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-bg-tertiary rounded-lg transition-colors text-text-tertiary"
          >
            <X size={18} />
          </button>
        </div>

        {/* Category Filter */}
        <div className="flex gap-2 flex-wrap">
          {categories.map(cat => (
            <button
              key={cat}
              onClick={() => setSelectedCategory(cat)}
              className={`
                px-3 py-1.5 rounded-lg text-xs font-medium transition-all
                ${selectedCategory === cat
                  ? 'bg-accent-purple text-white shadow-lg shadow-accent-purple/20'
                  : 'bg-bg-tertiary text-text-tertiary hover:text-text-secondary border border-border-subtle'
                }
              `}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Templates Grid */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="grid grid-cols-2 gap-3">
          {filteredTemplates.map((template, index) => {
            const Icon = template.icon;
            return (
              <motion.button
                key={template.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.05 }}
                onClick={() => handleSelectTemplate(template)}
                className="group flex flex-col items-start gap-3 p-4 rounded-xl border border-border-subtle hover:border-accent-purple/30 bg-bg-tertiary/30 hover:bg-bg-tertiary transition-all text-left"
              >
                <div className={`w-10 h-10 rounded-lg border flex items-center justify-center ${template.color}`}>
                  <Icon size={18} />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-text-primary group-hover:text-accent-purple transition-colors">
                    {template.name}
                  </h3>
                  <p className="text-[11px] text-text-tertiary mt-0.5 line-clamp-2">{template.description}</p>
                </div>
              </motion.button>
            );
          })}
        </div>

        {/* Custom Prompt */}
        <div className="mt-6">
          <button
            onClick={() => setShowCustom(!showCustom)}
            className="flex items-center gap-2 text-xs font-medium text-text-tertiary hover:text-accent-purple transition-colors mb-3"
          >
            <Sparkles size={14} />
            Or start with a custom prompt
          </button>

          <AnimatePresence>
            {showCustom && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
              >
                <textarea
                  value={customPrompt}
                  onChange={(e) => setCustomPrompt(e.target.value)}
                  placeholder="Describe what you want to accomplish..."
                  className="w-full bg-bg-tertiary border border-border-subtle focus:border-accent-purple/40 outline-none rounded-xl p-3 text-sm text-text-primary placeholder:text-text-tertiary resize-none h-24"
                />
                <button
                  onClick={handleCustomStart}
                  disabled={!customPrompt.trim()}
                  className="mt-2 px-4 py-2 bg-accent-purple text-white rounded-lg text-xs font-medium hover:bg-accent-purple/90 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                >
                  Start Session
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </motion.div>
  );
};

export default SessionTemplates;
