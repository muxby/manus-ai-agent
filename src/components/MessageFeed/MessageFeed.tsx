
import React, { useCallback, useLayoutEffect, useRef } from 'react';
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
    // This is only the first estimate. Each rendered row registers its
    // actual height below so long Markdown and exact text do not overlap.
    estimateSize: () => 120,
    getItemKey: index => messages[index] ? 'message:' + messages[index].id : 'loading',
    overscan: 5,
  });

  const virtualItems = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();

  const followTail = useCallback(() => {
    const el = parentRef.current;
    if (shouldAutoScroll.current && el && el.scrollHeight - el.scrollTop - el.clientHeight > 1) {
      el.scrollTop = el.scrollHeight;
    }
  }, []);
  // Actual row heights can arrive after the message list renders (and can
  // change on resize). Stay at the tail only while the reader follows it.
  useLayoutEffect(followTail, [messages, isLoading, totalSize, followTail]);
  useLayoutEffect(() => {
    const el = parentRef.current;
    if (!el || typeof ResizeObserver !== 'function') return;
    let current = true;
    let height = el.clientHeight;
    const observer = new ResizeObserver(() => {
      if (!current || parentRef.current !== el || !el.isConnected) return;
      // A height-only viewport resize can leave every row measurement and
      // virtual range unchanged. Reconcile the actual visible tail anyway.
      const nextHeight = el.clientHeight;
      if (height === nextHeight) return;
      height = nextHeight;
      followTail();
    });
    observer.observe(el);
    return () => { current = false; observer.disconnect(); };
  }, [followTail]);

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
      <div style={{ height: `${totalSize}px` }} className="relative shrink-0">
        {virtualItems.map((virtualItem) => {
          const message = messages[virtualItem.index];
          return (
            <div
              key={virtualItem.key}
              data-index={virtualItem.index}
              ref={virtualizer.measureElement}
              style={{
                transform: `translateY(${virtualItem.start}px)`,
              }}
              className="absolute left-0 top-0 w-full"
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

