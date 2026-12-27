
import React, { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { MessageItem } from './MessageItem';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ReadAloudControl } from './ReadAloudControl';
import type { LocalReadAloud } from './localReadAloud';
import { PinMessageButton } from './PinnedMessages';
import { EMPTY_MESSAGE_PINS, MAX_SESSION_MESSAGE_PINS, exactMessageToPin, matchesPinnedPresentation,
  samePinnedMessage, type SessionMessagePins } from './sessionMessagePins';
import type { TranscriptMessage } from '../../store/useTranscriptStore';
import { exactFeedRow, visibleFeedTarget } from './messagePinNavigation';

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  source?: import('../../store/useTranscriptStore').TranscriptMessage['source'];
  privateNoteTask?: true;
  htmlVerbatimReport?: true;
  textVerbatimReport?: true;
  readAloudCandidate?: true;
}

interface MessageFeedProps {
  messages: Message[];
  isLoading?: boolean;
  ownerSessionId?: string | null;
  readAloud?: LocalReadAloud;
  pins?: SessionMessagePins;
  pinSessionId?: string | null;
  pinRecords?: readonly TranscriptMessage[];
}

const noPins = () => EMPTY_MESSAGE_PINS;
const noSubscription = () => () => {};
const emptyRecords: readonly TranscriptMessage[] = [];

export const MessageFeed: React.FC<MessageFeedProps> = ({ messages, isLoading = false, ownerSessionId, readAloud, pins,
  pinSessionId, pinRecords = emptyRecords }) => {
  const parentRef = useRef<HTMLDivElement>(null);
  const shouldAutoScroll = useRef(true);
  const pinScrollHold = useRef(false);
  const pinSnapshot = useSyncExternalStore(pins?.subscribe ?? noSubscription,
    pins?.snapshot ?? noPins, noPins);
  const latest = useRef({ messages, pinSessionId });
  useLayoutEffect(() => { latest.current = { messages, pinSessionId }; }, [messages, pinSessionId]);
  const pendingTail = useRef<{ element: HTMLDivElement; frame: number } | null>(null);
  const getItemKey = useCallback((index: number) =>
    messages[index] ? 'message:' + messages[index].id : 'loading', [messages]);

  const virtualizer = useVirtualizer({
    count: messages.length + (isLoading ? 1 : 0),
    getScrollElement: () => parentRef.current,
    // This is only the first estimate. Each rendered row registers its
    // actual height below so long Markdown and exact text do not overlap.
    estimateSize: () => 120,
    getItemKey,
    overscan: 5,
  });

  const virtualItems = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();

  const cancelPendingTail = useCallback(() => {
    const pending = pendingTail.current;
    pendingTail.current = null;
    if (pending) cancelAnimationFrame(pending.frame);
  }, []);
  const followTail = useCallback(() => {
    const el = parentRef.current;
    if (!el || !shouldAutoScroll.current || pinScrollHold.current || pendingTail.current) return;
    // A scroll event can be pending when a parent render or row/viewport
    // measurement commits. Reconcile after scroll events, not synchronously
    // in that commit, so a reader's upward movement can retire tail following.
    const pending = { element: el, frame: 0 };
    pending.frame = requestAnimationFrame(() => {
      if (pendingTail.current !== pending) return;
      pendingTail.current = null;
      if (parentRef.current !== pending.element || !el.isConnected || !shouldAutoScroll.current || pinScrollHold.current) return;
      if (el.scrollHeight - el.scrollTop - el.clientHeight > 1) el.scrollTop = el.scrollHeight;
    });
    pendingTail.current = pending;
  }, []);
  const lastMessage = messages.at(-1);
  // The parent may rebuild the same array on an unrelated layout update.
  // Follow only actual tail/content or measured geometry changes.
  useLayoutEffect(() => cancelPendingTail, [cancelPendingTail]);
  useLayoutEffect(followTail, [messages.length, lastMessage?.id, lastMessage?.content, isLoading, totalSize, followTail]);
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

  // One explicit jump owns its own bounded local navigation. Do not use a
  // virtualizer scrollToIndex retry that could outlive the owner's receipt.
  // Each immediate movement uses the real virtualizer estimate or a measured
  // row and is rechecked before/after focus. An estimate is not success.
  useLayoutEffect(() => {
    const jump = pinSnapshot.jump, feed = parentRef.current;
    if (!pins || !jump || !feed || jump.owner !== pinSessionId || !pins.currentJump(jump)) return;
    shouldAutoScroll.current = false;
    pinScrollHold.current = true;
    cancelPendingTail();
    let frame = 0, cancelled = false, attempts = 0;
    const started = performance.now();
    let lastClock = started;
    const withinBudget = () => {
      const now = performance.now();
      if (!Number.isFinite(now) || !Number.isFinite(started) || now < lastClock || now - started > 1_600) return false;
      lastClock = now;
      return true;
    };
    const current = () => !cancelled && parentRef.current === feed && feed.isConnected &&
      latest.current.pinSessionId === jump.owner && pins.currentJump(jump);
    const cancel = () => { cancelled = true; if (frame) cancelAnimationFrame(frame); frame = 0; };
    const off = pins.subscribe(() => { if (!current()) cancel(); });
    // An unrelated real reader interaction wins over a pending jump.
    const interrupt = (event: Event) => { if (event.isTrusted && current()) pins.interruptJump(jump); };
    for (const kind of ['pointerdown', 'wheel', 'touchstart', 'keydown'])
      document.addEventListener(kind, interrupt, { capture: true, passive: true });
    const exactIndex = () => {
      const entries = latest.current.messages;
      const matching = entries.flatMap((message, index) => matchesPinnedPresentation(jump.pin, message) ? [index] : []);
      return matching.length === 1 ? matching[0] : undefined;
    };
    const exactRow = (index: number) => exactFeedRow(feed, index, jump.pin.id);
    const expired = () => {
      if (withinBudget()) return false;
      if (current()) pins.finishJump(jump, false);
      return true;
    };
    const changed = (index: number, row?: HTMLDivElement) => {
      if (!current()) return true;
      if (exactIndex() !== index || (row && exactRow(index) !== row)) {
        if (current()) pins.finishJump(jump, false);
        return true;
      }
      return expired() || !current();
    };
    const run = () => {
      frame = 0;
      if (!current()) return;
      if (++attempts > 36 || !withinBudget()) { pins.finishJump(jump, false); return; }
      const index = exactIndex();
      if (index === undefined) { pins.finishJump(jump, false); return; }
      const row = exactRow(index);
      if (row && visibleFeedTarget(feed, row)) {
        // The explicit Jump opts in to focus movement; prevent browser
        // defaults from scrolling a different ancestor or restoring tail.
        if (changed(index, row)) return;
        try { row.focus({ preventScroll: true }); } catch { pins.finishJump(jump, false); return; }
        if (!current() || expired()) return;
        if (exactIndex() === index && exactRow(index) === row && document.activeElement === row &&
            visibleFeedTarget(feed, row) && !expired() && current()) { pins.finishJump(jump, true); return; }
      } else {
        const estimate = row
          ? feed.scrollTop + row.getBoundingClientRect().top - feed.getBoundingClientRect().top
          : virtualizer.getOffsetForIndex(index, 'start')?.[0];
        if (typeof estimate !== 'number' || !Number.isFinite(estimate)) { pins.finishJump(jump, false); return; }
        const offset = Math.max(0, Math.min(estimate, feed.scrollHeight - feed.clientHeight));
        if (changed(index, row)) return;
        // Only this local scroll container and only a currently owned jump.
        feed.scrollTop = offset;
      }
      if (current() && !expired()) frame = requestAnimationFrame(run);
    };
    if (current()) frame = requestAnimationFrame(run);
    return () => {
      cancel(); off(); pins.interruptJump(jump);
      for (const kind of ['pointerdown', 'wheel', 'touchstart', 'keydown'])
        document.removeEventListener(kind, interrupt, true);
    };
  }, [pins, pinSessionId, pinSnapshot.jump, virtualizer, cancelPendingTail]);

  const resumeReaderScroll = (event: React.SyntheticEvent) => {
    if (event.nativeEvent.isTrusted && !pins?.snapshot().jump) pinScrollHold.current = false;
  };

  return (
    <div
      ref={parentRef}
      onWheelCapture={resumeReaderScroll}
      onPointerDownCapture={resumeReaderScroll}
      onTouchStartCapture={resumeReaderScroll}
      onKeyDownCapture={resumeReaderScroll}
      className="min-h-0 flex-1 overflow-y-auto bg-bg-primary flex flex-col"
      onScroll={(e) => {
        const el = e.currentTarget;
        if (pinScrollHold.current) { shouldAutoScroll.current = false; cancelPendingTail(); return; }
        shouldAutoScroll.current =
          el.scrollHeight - el.scrollTop - el.clientHeight < 100;
        if (!shouldAutoScroll.current) cancelPendingTail();
      }}
    >
      <div style={{ height: `${totalSize}px` }} className="relative shrink-0">
        {virtualItems.map((virtualItem) => {
          const message = messages[virtualItem.index];
          const pin = message && pins && pinSessionId && pinSessionId === pinSnapshot.owner
            ? exactMessageToPin(pinRecords, message) : undefined;
          return (
            <div
              key={virtualItem.key}
              data-index={virtualItem.index}
              data-message-id={message?.id}
              tabIndex={pin ? -1 : undefined}
              ref={virtualizer.measureElement}
              style={{
                transform: `translateY(${virtualItem.start}px)`,
              }}
              className="absolute left-0 top-0 w-full focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-accent-purple"
            >
              {message ? (
                <MessageItem message={message} readAloud={message.readAloudCandidate && ownerSessionId && readAloud
                  ? <ReadAloudControl sessionId={ownerSessionId} message={message} controller={readAloud} />
                  : undefined} pinControl={pin && pins && pinSessionId && (
                  <PinMessageButton controller={pins} owner={pinSessionId} snapshot={pinSnapshot}
                    message={pin} isPinned={pinSnapshot.pins.some(entry => samePinnedMessage(entry, pin))}
                    full={pinSnapshot.pins.length >= MAX_SESSION_MESSAGE_PINS}
                    currentRow={button => {
                      const feed = parentRef.current;
                      if (!feed || latest.current.pinSessionId !== pinSessionId) return false;
                      const currentMessage = latest.current.messages[virtualItem.index];
                      const row = exactFeedRow(feed, virtualItem.index, pin.id);
                      return !!row && !!currentMessage && matchesPinnedPresentation(pin, currentMessage) &&
                        row.contains(button) && visibleFeedTarget(feed, button);
                    }} />
                )} />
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

