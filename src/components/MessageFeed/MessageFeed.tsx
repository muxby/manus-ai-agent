
import React, { useEffect, useRef } from 'react';
import { MessageItem } from './MessageItem';
import { useVirtualizer } from '@tanstack/react-virtual';

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  source?: import('../../store/useTranscriptStore').TranscriptMessage['source'];
  privateNoteTask?: true;
  htmlVerbatimReport?: true;
  textVerbatimReport?: true;
}

interface MessageFeedProps {
  messages: Message[];
  isLoading?: boolean;
}

export const MessageFeed: React.FC<MessageFeedProps> = ({ messages, isLoading = false }) => {
  const parentRef = useRef<HTMLDivElement>(null);
  const shouldAutoScroll = useRef(true);

  const virtualizer = useVirtualizer({
    count: messages.length + (isLoading ? 1 : 0),
    getScrollElement: () => parentRef.current,
    estimateSize: () => 120,
    overscan: 5,
  });

  useEffect(() => {
    if (shouldAutoScroll.current && parentRef.current) {
      parentRef.current.scrollTop = parentRef.current.scrollHeight;
    }
  }, [messages]);

  const virtualItems = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();

  return (
    <div
      ref={parentRef}
      className="min-h-0 flex-1 overflow-y-auto bg-bg-primary flex flex-col"
      onScroll={(e) => {
        const el = e.currentTarget;
        shouldAutoScroll.current =
          el.scrollHeight - el.scrollTop - el.clientHeight < 100;
      }}
    >
      <div style={{ height: `${totalSize}px` }} className="relative">
        {virtualItems.map((virtualItem) => {
          const message = messages[virtualItem.index];
          return (
            <div
              key={virtualItem.key}
              data-index={virtualItem.index}
              style={{
                transform: `translateY(${virtualItem.start}px)`,
              }}
              className="absolute w-full"
            >
              {message ? (
                <MessageItem message={message} />
              ) : isLoading ? (
                <LoadingMessage />
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
};

const LoadingMessage = () => (
  <div className="p-4 border-l-4 border-purple-500">
    <div className="flex items-center gap-2">
      <div className="animate-pulse h-4 w-4 bg-purple-500 rounded-full" />
      <div className="animate-pulse h-4 w-32 bg-bg-tertiary rounded" />
    </div>
    <p className="text-xs text-text-tertiary mt-1">Thinking...</p>
  </div>
);

