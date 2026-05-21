
import React, { useState, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { SmilePlus, ThumbsUp, ThumbsDown, Lightbulb, Star, Heart, Zap, Check } from 'lucide-react';

export interface Reaction {
  emoji: string;
  count: number;
  users: string[];
  reacted: boolean;
}

interface MessageReactionsProps {
  messageId: string;
  reactions?: Reaction[];
  onReact?: (messageId: string, emoji: string) => void;
  onRemoveReaction?: (messageId: string, emoji: string) => void;
}

const QUICK_REACTIONS = [
  { emoji: '👍', icon: ThumbsUp, label: 'Helpful' },
  { emoji: '👎', icon: ThumbsDown, label: 'Not helpful' },
  { emoji: '💡', icon: Lightbulb, label: 'Insightful' },
  { emoji: '⭐', icon: Star, label: 'Important' },
  { emoji: '❤️', icon: Heart, label: 'Love' },
  { emoji: '⚡', icon: Zap, label: 'Quick' },
  { emoji: '✅', icon: Check, label: 'Correct' },
];

export const MessageReactions: React.FC<MessageReactionsProps> = ({
  messageId,
  reactions = [],
  onReact,
  onRemoveReaction,
}) => {
  const [showPicker, setShowPicker] = useState(false);

  const handleReact = useCallback((emoji: string) => {
    const existing = reactions.find(r => r.emoji === emoji);
    if (existing?.reacted) {
      onRemoveReaction?.(messageId, emoji);
    } else {
      onReact?.(messageId, emoji);
    }
    setShowPicker(false);
  }, [messageId, reactions, onReact, onRemoveReaction]);

  return (
    <div className="flex items-center gap-1.5 mt-2">
      <AnimatePresence>
        {reactions.map((reaction) => (
          <motion.button
            key={reaction.emoji}
            initial={{ opacity: 0, scale: 0.5 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.5 }}
            onClick={() => handleReact(reaction.emoji)}
            className={`
              flex items-center gap-1 px-2 py-1 rounded-full text-xs border transition-all
              ${reaction.reacted
                ? 'bg-accent-purple/20 border-accent-purple/40 text-accent-purple'
                : 'bg-bg-tertiary border-border-subtle text-text-tertiary hover:border-accent-purple/30 hover:text-text-secondary'
              }
            `}
            title={`${reaction.count} reaction${reaction.count !== 1 ? 's' : ''}`}
          >
            <span>{reaction.emoji}</span>
            <span className="font-mono text-[10px]">{reaction.count}</span>
          </motion.button>
        ))}
      </AnimatePresence>

      <div className="relative">
        <button
          onClick={() => setShowPicker(!showPicker)}
          className="p-1.5 rounded-full text-text-tertiary hover:text-text-secondary hover:bg-bg-tertiary transition-all opacity-0 group-hover:opacity-100"
        >
          <SmilePlus size={14} />
        </button>

        <AnimatePresence>
          {showPicker && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setShowPicker(false)} />
              <motion.div
                initial={{ opacity: 0, y: 8, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.95 }}
                className="absolute bottom-full left-0 mb-2 z-50 bg-bg-secondary border border-border-subtle rounded-xl shadow-xl p-2 flex flex-col gap-1 min-w-[180px]"
              >
                <div className="text-[10px] text-text-tertiary uppercase tracking-wider font-medium px-2 py-1">React</div>
                <div className="grid grid-cols-4 gap-1">
                  {QUICK_REACTIONS.map(({ emoji, icon: Icon, label }) => (
                    <button
                      key={emoji}
                      onClick={() => handleReact(emoji)}
                      className={`
                        flex flex-col items-center gap-1 p-2 rounded-lg transition-all text-xs
                        hover:bg-bg-tertiary
                        ${reactions.some(r => r.emoji === emoji && r.reacted) ? 'bg-accent-purple/10 text-accent-purple' : 'text-text-secondary'}
                      `}
                      title={label}
                    >
                      <span className="text-base">{emoji}</span>
                    </button>
                  ))}
                </div>
              </motion.div>
            </>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};

export default MessageReactions;
