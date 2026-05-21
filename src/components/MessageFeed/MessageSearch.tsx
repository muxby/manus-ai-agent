
import React, { useState, useCallback, useEffect, useRef } from 'react';
import { Search, X, ChevronUp, ChevronDown, TextSearch } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

interface MessageSearchProps {
  onSearch: (query: string) => { messageId: string; content: string; index: number }[];
  onNavigateToResult?: (messageId: string) => void;
}

export const MessageSearch: React.FC<MessageSearchProps> = ({
  onSearch,
  onNavigateToResult,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<{ messageId: string; content: string; index: number }[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'f') {
        e.preventDefault();
        setIsOpen(prev => !prev);
      }
      if (e.key === 'Escape' && isOpen) {
        setIsOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [isOpen]);

  const handleSearch = useCallback((value: string) => {
    setQuery(value);
    if (value.trim().length > 1) {
      const searchResults = onSearch(value);
      setResults(searchResults);
      setCurrentIndex(0);
    } else {
      setResults([]);
    }
  }, [onSearch]);

  const navigateResult = useCallback((direction: 'up' | 'down') => {
    if (results.length === 0) return;
    const newIndex = direction === 'down'
      ? (currentIndex + 1) % results.length
      : (currentIndex - 1 + results.length) % results.length;
    setCurrentIndex(newIndex);
    onNavigateToResult?.(results[newIndex].messageId);
  }, [results, currentIndex, onNavigateToResult]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;
      if (e.key === 'Enter') {
        navigateResult(e.shiftKey ? 'up' : 'down');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, navigateResult]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0, y: -10, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -10, scale: 0.95 }}
          className="absolute top-16 right-6 z-50 bg-bg-secondary/95 backdrop-blur-xl border border-border-subtle rounded-xl shadow-2xl p-3 w-96"
        >
          <div className="flex items-center gap-2 mb-2">
            <TextSearch size={14} className="text-text-tertiary" />
            <span className="text-xs font-medium text-text-secondary uppercase tracking-wider">Search Messages</span>
            <button
              onClick={() => setIsOpen(false)}
              className="ml-auto p-1 hover:bg-bg-tertiary rounded transition-colors text-text-tertiary"
            >
              <X size={12} />
            </button>
          </div>

          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary" size={14} />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => handleSearch(e.target.value)}
              placeholder="Search in conversation..."
              className="w-full bg-bg-tertiary border border-border-subtle focus:border-accent-purple/40 outline-none rounded-lg py-2 pl-9 pr-20 text-sm text-text-primary transition-all"
            />
            {results.length > 0 && (
              <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                <span className="text-[10px] text-text-tertiary font-mono">
                  {currentIndex + 1}/{results.length}
                </span>
                <button
                  onClick={() => navigateResult('up')}
                  className="p-1 hover:bg-bg-tertiary rounded text-text-tertiary hover:text-text-secondary transition-colors"
                >
                  <ChevronUp size={14} />
                </button>
                <button
                  onClick={() => navigateResult('down')}
                  className="p-1 hover:bg-bg-tertiary rounded text-text-tertiary hover:text-text-secondary transition-colors"
                >
                  <ChevronDown size={14} />
                </button>
              </div>
            )}
          </div>

          <AnimatePresence>
            {results.length > 0 && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="mt-2 max-h-48 overflow-y-auto"
              >
                {results.slice(0, 5).map((result, i) => (
                  <button
                    key={result.messageId}
                    onClick={() => {
                      setCurrentIndex(i);
                      onNavigateToResult?.(result.messageId);
                    }}
                    className={`
                      w-full text-left px-3 py-2 rounded-lg text-xs transition-all mb-1
                      ${i === currentIndex
                        ? 'bg-accent-purple/10 border border-accent-purple/30 text-text-primary'
                        : 'hover:bg-bg-tertiary text-text-secondary border border-transparent'
                      }
                    `}
                  >
                    <div className="truncate" dangerouslySetInnerHTML={{
                      __html: highlightMatch(result.content, query)
                    }} />
                  </button>
                ))}
              </motion.div>
            )}

            {query.length > 1 && results.length === 0 && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="mt-2 text-center py-4 text-text-tertiary text-xs"
              >
                No results found
              </motion.div>
            )}
          </AnimatePresence>

          <div className="mt-2 pt-2 border-t border-border-subtle/50 text-[10px] text-text-tertiary flex items-center justify-between">
            <span><kbd className="px-1.5 py-0.5 bg-bg-tertiary rounded text-[9px] font-mono">Enter</kbd> to navigate</span>
            <span><kbd className="px-1.5 py-0.5 bg-bg-tertiary rounded text-[9px] font-mono">Esc</kbd> to close</span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

function highlightMatch(text: string, query: string): string {
  const regex = new RegExp(`(${escapeRegex(query)})`, 'gi');
  return text.replace(regex, '<mark class="bg-accent-purple/30 text-accent-purple rounded px-0.5">$1</mark>');
}

function escapeRegex(string: string): string {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export default MessageSearch;
