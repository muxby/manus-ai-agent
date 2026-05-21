
import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { MessageCircle, ChevronDown, CornerDownRight, X } from 'lucide-react';

export interface ThreadReply {
  id: string;
  content: string;
  author: string;
  timestamp: number;
  reactions: { emoji: string; count: number }[];
}

export interface Thread {
  id: string;
  parentMessageId: string;
  replies: ThreadReply[];
  participantCount: number;
}

interface ThreadRepliesProps {
  thread: Thread;
  onReply?: (threadId: string, content: string) => void;
  onClose?: () => void;
}

export const ThreadReplies: React.FC<ThreadRepliesProps> = ({
  thread,
  onReply,
  onClose,
}) => {
  const [replyText, setReplyText] = useState('');
  const [isExpanded, setIsExpanded] = useState(true);

  const handleSubmitReply = () => {
    if (!replyText.trim()) return;
    onReply?.(thread.id, replyText);
    setReplyText('');
  };

  return (
    <motion.div
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 20 }}
      className="w-72 bg-bg-secondary border-l border-border-subtle flex flex-col h-full"
    >
      {/* Header */}
      <div className="flex items-center justify-between p-4 border-b border-border-subtle">
        <div className="flex items-center gap-2">
          <MessageCircle size={14} className="text-accent-purple" />
          <span className="text-xs font-semibold text-text-primary">Thread</span>
          <span className="text-[10px] text-text-tertiary bg-bg-tertiary px-1.5 py-0.5 rounded-full">
            {thread.replies.length}
          </span>
        </div>
        <button
          onClick={onClose}
          className="p-1 hover:bg-bg-tertiary rounded transition-colors text-text-tertiary"
        >
          <X size={14} />
        </button>
      </div>

      {/* Replies */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {thread.replies.map((reply, index) => (
          <motion.div
            key={reply.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: index * 0.05 }}
            className="group"
          >
            <div className="flex items-start gap-2">
              <CornerDownRight size={12} className="text-text-tertiary mt-1 shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-[10px] font-semibold text-accent-purple">
                    {reply.author}
                  </span>
                  <span className="text-[9px] text-text-tertiary">
                    {new Date(reply.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                <p className="text-xs text-text-secondary leading-relaxed">{reply.content}</p>

                {reply.reactions.length > 0 && (
                  <div className="flex gap-1 mt-1.5">
                    {reply.reactions.map((reaction, i) => (
                      <span
                        key={i}
                        className="text-[10px] bg-bg-tertiary border border-border-subtle px-1.5 py-0.5 rounded-full"
                      >
                        {reaction.emoji} {reaction.count}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        ))}

        {thread.replies.length === 0 && (
          <div className="text-center py-8 text-text-tertiary text-xs">
            <MessageCircle size={24} className="mx-auto mb-2 opacity-30" />
            <p>No replies yet</p>
            <p className="text-[10px] mt-1 opacity-60">Be the first to reply</p>
          </div>
        )}
      </div>

      {/* Reply Input */}
      <div className="p-3 border-t border-border-subtle">
        <div className="flex gap-2">
          <input
            type="text"
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            placeholder="Reply in thread..."
            className="flex-1 bg-bg-tertiary border border-border-subtle focus:border-accent-purple/40 outline-none rounded-lg px-3 py-2 text-xs text-text-primary"
            onKeyDown={(e) => e.key === 'Enter' && handleSubmitReply()}
          />
          <button
            onClick={handleSubmitReply}
            disabled={!replyText.trim()}
            className="px-3 py-2 bg-accent-purple text-white rounded-lg text-xs font-medium hover:bg-accent-purple/90 disabled:opacity-50 transition-all"
          >
            Reply
          </button>
        </div>
      </div>
    </motion.div>
  );
};

// Thread indicator shown on messages with threads
export const ThreadIndicator: React.FC<{
  replyCount: number;
  participantCount: number;
  onClick: () => void;
}> = ({ replyCount, participantCount, onClick }) => (
  <button
    onClick={onClick}
    className="flex items-center gap-1.5 mt-2 text-[11px] text-accent-purple hover:text-accent-purple/80 bg-accent-purple/10 hover:bg-accent-purple/20 border border-accent-purple/20 rounded-lg px-2.5 py-1.5 transition-all w-fit group"
  >
    <MessageCircle size={12} />
    <span className="font-medium">{replyCount} replies</span>
    <span className="text-accent-purple/60">from {participantCount} participant{participantCount !== 1 ? 's' : ''}</span>
    <ChevronDown size={10} className="group-hover:translate-y-0.5 transition-transform" />
  </button>
);

export default ThreadReplies;
