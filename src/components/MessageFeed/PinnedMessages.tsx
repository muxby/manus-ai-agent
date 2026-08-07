
import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Pin, X, ChevronRight, PinOff } from 'lucide-react';

export interface PinnedMessage {
  id: string;
  messageId: string;
  content: string;
  author: string;
  pinnedAt: number;
  pinnedBy: string;
}

interface PinnedMessagesProps {
  pinnedMessages: PinnedMessage[];
  onUnpin?: (id: string) => void;
  onNavigateToMessage?: (messageId: string) => void;
}

export const PinnedMessages: React.FC<PinnedMessagesProps> = ({
  pinnedMessages,
  onUnpin,
  onNavigateToMessage,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);

  if (pinnedMessages.length === 0) return null;

  return (
    <div className="border-b border-border-subtle bg-bg-secondary/30">
      <button
        onClick={() => setIsExpanded(!isExpanded)}
        className="w-full flex items-center gap-2 px-4 py-2.5 text-left hover:bg-bg-tertiary/30 transition-all"
      >
        <Pin size={14} className="text-accent-purple shrink-0" />
        <span className="text-xs font-medium text-text-secondary">
          {pinnedMessages.length} pinned message{pinnedMessages.length !== 1 ? 's' : ''}
        </span>
        <ChevronRight
          size={12}
          className={`text-text-tertiary transition-transform ml-auto ${isExpanded ? 'rotate-90' : ''}`}
        />
      </button>

      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <div className="px-4 pb-3 space-y-2">
              {pinnedMessages.map((pinned) => (
                <motion.div
                  key={pinned.id}
                  layout
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  className="group flex items-start gap-2 bg-bg-tertiary/50 border border-border-subtle rounded-lg p-3 hover:border-accent-purple/20 transition-all cursor-pointer"
                  onClick={() => onNavigateToMessage?.(pinned.messageId)}
                >
                  <Pin size={12} className="text-accent-purple shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-[10px] font-semibold text-accent-purple uppercase tracking-wider">
                        {pinned.author}
                      </span>
                      <span className="text-[9px] text-text-tertiary">
                        {new Date(pinned.pinnedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                      </span>
                    </div>
                    <p className="text-xs text-text-secondary line-clamp-2">{pinned.content}</p>
                  </div>
                  <button
                    onClick={(e) => { e.stopPropagation(); onUnpin?.(pinned.id); }}
                    className="opacity-0 group-hover:opacity-100 p-1 hover:bg-hover-overlay rounded transition-all text-text-tertiary hover:text-red-400"
                  >
                    <PinOff size={12} />
                  </button>
                </motion.div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export const PinMessageButton: React.FC<{
  messageId: string;
  isPinned: boolean;
  onTogglePin: (messageId: string) => void;
}> = ({ messageId, isPinned, onTogglePin }) => (
  <button
    onClick={() => onTogglePin(messageId)}
    className={`
      p-1.5 rounded-lg transition-all
      ${isPinned
        ? 'text-accent-purple bg-accent-purple/10 hover:bg-accent-purple/20'
        : 'text-text-tertiary hover:text-text-secondary hover:bg-hover-overlay opacity-0 group-hover:opacity-100'
      }
    `}
    title={isPinned ? 'Unpin message' : 'Pin message'}
  >
    <Pin size={12} />
  </button>
);

export default PinnedMessages;
