
import React, { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { MessageItem } from './MessageItem';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ReadAloudControl } from './ReadAloudControl';
import type { LocalReadAloud } from './localReadAloud';
import { PinMessageButton } from './PinnedMessages';
import { EMPTY_MESSAGE_PINS, MAX_SESSION_MESSAGE_PINS, exactMessageToPin, matchesPinnedPresentation,pinOwnerFromState,
  samePinnedMessage, type SessionMessagePins } from './sessionMessagePins';
import type { TranscriptMessage } from '../../store/useTranscriptStore';
import { exactFeedRow, visibleFeedTarget } from './messagePinNavigation';
import {useAgentStore} from '../../store/useAgentStore';
import {measureFeedScroll,followAfterScroll,distanceFromFeedTail,type FeedScrollStamp,type ReaderIntent} from './messageTailPolicy';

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
const latestControlLabel='Go to latest messages';

// The reader explicitly resumes the ordinary live tail, not a particular
// task or a different ancestor. Refuse clipped, covered or stale controls.
function visibleLatestControl(feed:HTMLDivElement,button:HTMLButtonElement):boolean{
  try{
    const strip=button.parentElement,middle=feed.parentElement;
    const stages=document.querySelectorAll('.workspace-stage');
    if(!feed.isConnected||!button.isConnected||!strip||!middle||strip.parentElement!==middle||
      feed.nextElementSibling!==strip||strip.getAttribute('data-latest-messages-controls')!=='true'||
      button.type!=='button'||button.disabled||button.textContent!==latestControlLabel||
      stages.length!==1||!stages[0].contains(middle)||
      document.querySelectorAll('[data-latest-messages-controls="true"]').length!==1||document.hidden||document.visibilityState!=='visible'||
      !document.hasFocus()||document.querySelector('dialog[open],[role="dialog"]'))return false;
    const vv=window.visualViewport;
    if(vv&&(![vv.width,vv.height,vv.offsetLeft,vv.offsetTop,vv.scale].every(Number.isFinite)||
      vv.width<=0||vv.height<=0||vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0))return false;
    let l=0,t=0,r=vv?Math.min(innerWidth,vv.width):innerWidth,b=vv?Math.min(innerHeight,vv.height):innerHeight;
    const box=button.getBoundingClientRect();
    if(![l,t,r,b,box.left,box.top,box.right,box.bottom].every(Number.isFinite)||box.width<=0||box.height<=0)return false;
    for(let el:HTMLElement|null=button,depth=0;el;el=el.parentElement){
      if(++depth>128||el.hidden||el.inert||el.getAttribute('aria-hidden')==='true')return false;
      const css=getComputedStyle(el);
      if(css.display==='none'||css.visibility!=='visible'||!Number.isFinite(Number(css.opacity))||Number(css.opacity)<=0)return false;
      if(el===button)continue;
      const q=el.getBoundingClientRect(),x=q.left+el.clientLeft,y=q.top+el.clientTop;
      if(![x,y,el.clientWidth,el.clientHeight].every(Number.isFinite))return false;
      if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowX)){l=Math.max(l,x);r=Math.min(r,x+el.clientWidth);}
      if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowY)){t=Math.max(t,y);b=Math.min(b,y+el.clientHeight);}
    }
    if(box.left<l||box.top<t||box.right>r||box.bottom>b)return false;
    const dx=Math.min(6,box.width/4),dy=Math.min(6,box.height/4);
    const points=[[box.left+dx,box.top+dy],[box.right-dx,box.top+dy],[box.left+dx,box.bottom-dy],
      [box.right-dx,box.bottom-dy],[(box.left+box.right)/2,(box.top+box.bottom)/2]];
    return points.every(([x,y])=>{const hit=document.elementFromPoint(x,y);return !!hit&&button.contains(hit);})&&
      button.isConnected&&feed.isConnected&&feed.nextElementSibling===strip&&strip.parentElement===middle;
  }catch{return false;}
}

export const MessageFeed: React.FC<MessageFeedProps> = ({ messages, isLoading = false, ownerSessionId, readAloud, pins,
  pinSessionId, pinRecords = emptyRecords }) => {
  const parentRef = useRef<HTMLDivElement>(null);
  const shouldAutoScroll = useRef(true);
  const pinScrollHold = useRef(false);
  const scrollStamp=useRef<FeedScrollStamp|undefined>(undefined);
  const readerDirection=useRef<{kind:'away'|'toward';until:number}|undefined>(undefined);
  const pointerReading=useRef(false);
  const touchReading=useRef(false);
  const touchOrigin=useRef<{id:number;y:number;feed:HTMLDivElement}|null>(null);
  // The ordinary local feed's life, not the current task or a durable
  // follow request. An observed owner/view/visibility change retires all
  // queued movement even if React batches A→B→A into the same element.
  type TailLife={element:HTMLDivElement;owner:string;epoch:number;active:boolean;pageHidden:boolean};
  const tailLife=useRef<TailLife|null>(null);
  type LatestReceipt=Readonly<{life:TailLife;epoch:number;feed:HTMLDivElement;button:HTMLButtonElement}>;
  const latestButton=useRef<HTMLButtonElement>(null);
  const latestReceipt=useRef<LatestReceipt|null>(null);
  const latestActivation=useRef<{event:MouseEvent;receipt:LatestReceipt}|null>(null);
  const [,refreshLatestControl]=React.useState(0);
  const pinSnapshot = useSyncExternalStore(pins?.subscribe ?? noSubscription,
    pins?.snapshot ?? noPins, noPins);
  const latest = useRef({ messages, pinSessionId });
  useLayoutEffect(() => { latest.current = { messages, pinSessionId }; }, [messages, pinSessionId]);
  const pendingTail = useRef<{ element: HTMLDivElement; life:TailLife; epoch:number; frame: number } | null>(null);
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
  // Distinguish a committed virtualizer measurement even if an intermediate
  // native scroll event still reports the preceding DOM scroll height.
  const committedVirtualSize=useRef(totalSize);
  useLayoutEffect(()=>{committedVirtualSize.current=totalSize;},[totalSize]);

  const cancelPendingTail = useCallback(() => {
    const pending = pendingTail.current;
    pendingTail.current = null;
    if (pending) cancelAnimationFrame(pending.frame);
  }, []);
  const liveTail=useCallback((life:TailLife|null=tailLife.current)=>{
    try{
      if(!life||tailLife.current!==life||!life.active||life.pageHidden||
        parentRef.current!==life.element||!life.element.isConnected||document.hidden||document.visibilityState!=='visible')return false;
      const state=useAgentStore.getState();
      return pinOwnerFromState(state)===life.owner&&useAgentStore.getState()===state&&tailLife.current===life;
    }catch{return false;}
  },[]);
  const activeReaderIntent=useCallback(():ReaderIntent=>{
    const direction=readerDirection.current;
    if(direction&&performance.now()<=direction.until)return direction.kind;
    readerDirection.current=undefined;
    return pointerReading.current||touchReading.current?'reader':'none';
  },[]);
  // Register a fresh element/session lifetime before the initial tail RAF.
  // Do not re-arm old intent on a passive page/view/session return.
  useLayoutEffect(()=>{
    const element=parentRef.current;
    if(!element||!ownerSessionId)return;
    const life:TailLife={element,owner:ownerSessionId,epoch:0,active:true,pageHidden:false};
    tailLife.current=life;shouldAutoScroll.current=true;scrollStamp.current=measureFeedScroll(element,committedVirtualSize.current);
    const retire=()=>{
      if(tailLife.current!==life)return;
      const refresh=life.active&&(latestReceipt.current?.life===life||liveTail(life));
      latestReceipt.current=null;latestActivation.current=null;
      life.epoch++;shouldAutoScroll.current=false;scrollStamp.current=undefined;readerDirection.current=undefined;
      pointerReading.current=false;touchReading.current=false;touchOrigin.current=null;cancelPendingTail();
      // A newly visible owner can use a fresh control, but the in-flight
      // native click from before an owner/visibility ABA stays retired.
      if(refresh)refreshLatestControl(value=>value+1);
    };
    const off=useAgentStore.subscribe((next,previous)=>{
      if(pinOwnerFromState(next)!==life.owner||pinOwnerFromState(previous)!==life.owner)retire();
    });
    const visibility=()=>retire();
    const hide=()=>{life.pageHidden=true;retire();};
    const show=()=>{life.pageHidden=false;retire();};
    const endPointer=(event:Event)=>{if(event.isTrusted)pointerReading.current=false;};
    const endTouch=(event:Event)=>{if(event.isTrusted){touchReading.current=false;touchOrigin.current=null;}};
    const clearGesturesOnBlur=()=>{pointerReading.current=false;touchReading.current=false;touchOrigin.current=null;readerDirection.current=undefined;};
    document.addEventListener('visibilitychange',visibility);
    window.addEventListener('pagehide',hide);window.addEventListener('pageshow',show);
    window.addEventListener('pointerup',endPointer,true);window.addEventListener('pointercancel',endPointer,true);
    window.addEventListener('touchend',endTouch,true);window.addEventListener('touchcancel',endTouch,true);
    window.addEventListener('blur',clearGesturesOnBlur);
    return ()=>{
      life.active=false;off();
      document.removeEventListener('visibilitychange',visibility);
      window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',show);
      window.removeEventListener('pointerup',endPointer,true);window.removeEventListener('pointercancel',endPointer,true);
      window.removeEventListener('touchend',endTouch,true);window.removeEventListener('touchcancel',endTouch,true);
      window.removeEventListener('blur',clearGesturesOnBlur);
      retire();if(tailLife.current===life)tailLife.current=null;
    };
  },[ownerSessionId,cancelPendingTail,liveTail]);
  useLayoutEffect(()=>{
    const life=tailLife.current,feed=parentRef.current,button=latestButton.current;
    if(!life||!feed||!button||!liveTail(life)||!button.isConnected||
      feed.nextElementSibling!==button.parentElement){
      latestReceipt.current=null;latestActivation.current=null;return;
    }
    const existing=latestReceipt.current;
    if(!existing||existing.life!==life||existing.epoch!==life.epoch||existing.feed!==feed||existing.button!==button){
      latestActivation.current=null;
      latestReceipt.current=Object.freeze({life,epoch:life.epoch,feed,button});
    }
  });
  const followTail = useCallback(() => {
    const life=tailLife.current,el=parentRef.current;
    if (!life||!el||!liveTail(life)||!shouldAutoScroll.current||pinScrollHold.current||pins?.snapshot().jump||pendingTail.current)return;
    // A reader's event can still be pending. Observe real local geometry
    // again before any movement, not just when the React commit scheduled.
    const pending={element:el,life,epoch:life.epoch,frame:0};
    pending.frame=requestAnimationFrame(()=>{
      if(pendingTail.current!==pending)return;
      pendingTail.current=null;
      if(!liveTail(pending.life)||pending.life.epoch!==pending.epoch||parentRef.current!==pending.element||
        !shouldAutoScroll.current||pinScrollHold.current||pins?.snapshot().jump)return;
      const stamp=measureFeedScroll(el,committedVirtualSize.current);
      if(!stamp)return; // an unmeasured/hidden viewport is never a scroll target
      const following=followAfterScroll(shouldAutoScroll.current,scrollStamp.current,stamp,activeReaderIntent());
      scrollStamp.current=stamp;shouldAutoScroll.current=following;
      if(!following)return;
      if(distanceFromFeedTail(stamp)>1&&liveTail(pending.life)&&pending.life.epoch===pending.epoch&&!pinScrollHold.current&&!pins?.snapshot().jump){
        el.scrollTop=el.scrollHeight;
        scrollStamp.current=measureFeedScroll(el,committedVirtualSize.current);
      }
    });
    pendingTail.current=pending;
  },[liveTail,activeReaderIntent,pins]);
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
    readerDirection.current=undefined;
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

  const resumeReaderScroll=(event:React.SyntheticEvent):boolean=>{
    if(!event.nativeEvent.isTrusted||!liveTail())return false;
    if(!pins?.snapshot().jump)pinScrollHold.current=false;
    const el=parentRef.current;
    if(el&&!scrollStamp.current)scrollStamp.current=measureFeedScroll(el,committedVirtualSize.current);
    return true;
  };
  // A trusted event inside a nested scrollable preview is not feed
  // navigation. Resolve only the actual connected enclosing feed surface.
  const readerSurface=(target:EventTarget|null)=>{
    const feed=parentRef.current;
    if(!feed||!liveTail()||!(target instanceof Node)||!feed.contains(target))return false;
    let element=target instanceof Element?target:target.parentElement;
    for(let depth=0;element&&element!==feed;element=element.parentElement){
      if(++depth>128)return false;
      const css=getComputedStyle(element);
      if(/^(auto|scroll|overlay)$/.test(css.overflowY)&&element.scrollHeight>element.clientHeight+1)return false;
    }
    return element===feed;
  };
  const scrollbarPointer=(event:React.PointerEvent<HTMLDivElement>)=>{
    const feed=event.currentTarget;
    if(event.target!==feed||!event.isPrimary||event.button!==0||feed!==parentRef.current||feed.scrollHeight<=feed.clientHeight+1)return false;
    const r=feed.getBoundingClientRect(),x=event.clientX,y=event.clientY,left=r.left+feed.clientLeft;
    // Evidence of the actual feed's own scrollbar rail, not a pointer
    // click on an arbitrary message/button. Overlay scrollbar movement
    // still retires on stable upward offset; wheel/end can explicitly resume.
    return [x,y,r.left,r.right,r.top,r.bottom,left].every(Number.isFinite)&&
      x>=r.left&&x<r.right&&y>=r.top&&y<r.bottom&&(x<left||x>=left+feed.clientWidth);
  };
  const explicitDirection=(kind:'away'|'toward')=>{
    const el=parentRef.current;if(!el||!liveTail()||pinScrollHold.current||pins?.snapshot().jump)return;
    readerDirection.current={kind,until:performance.now()+400};
    if(kind==='away'){
      shouldAutoScroll.current=false;cancelPendingTail();return;
    }
    const stamp=measureFeedScroll(el,committedVirtualSize.current);
    if(stamp&&distanceFromFeedTail(stamp)<100){
      // Genuine down/end near the existing bottom opts into ordinary follow.
      scrollStamp.current=stamp;shouldAutoScroll.current=true;followTail();
    }
  };

  const ownsLatestControl=(receipt:LatestReceipt)=>{
    const current=()=>latestReceipt.current===receipt&&liveTail(receipt.life)&&
      receipt.life.epoch===receipt.epoch&&parentRef.current===receipt.feed&&
      latestButton.current===receipt.button&&!pins?.snapshot().jump;
    try{return current()&&visibleLatestControl(receipt.feed,receipt.button)&&current();}
    catch{return false;}
  };
  const captureLatest=(event:React.MouseEvent<HTMLButtonElement>)=>{
    latestActivation.current=null;
    const receipt=latestReceipt.current;
    if(event.nativeEvent.isTrusted&&receipt&&event.currentTarget===receipt.button&&ownsLatestControl(receipt))
      latestActivation.current={event:event.nativeEvent,receipt};
  };
  const goLatest=(event:React.MouseEvent<HTMLButtonElement>)=>{
    const activation=latestActivation.current;
    latestActivation.current=null;
    if(!event.nativeEvent.isTrusted||!activation||activation.event!==event.nativeEvent||
      event.currentTarget!==activation.receipt.button||!ownsLatestControl(activation.receipt))return;
    const {feed,life,epoch}=activation.receipt;
    const stamp=measureFeedScroll(feed,committedVirtualSize.current);
    if(!stamp||!ownsLatestControl(activation.receipt)||life.epoch!==epoch)return;
    // This trusted reader action (including keyboard activation) opts into
    // following again. It does not move focus, submit, or own a task.
    cancelPendingTail();
    pointerReading.current=false;touchReading.current=false;touchOrigin.current=null;
    readerDirection.current=undefined;pinScrollHold.current=false;
    scrollStamp.current=stamp;shouldAutoScroll.current=true;
    followTail(); // existing single, current-feed/epoch-checked local RAF
  };

  return (
    <>
    <div
      ref={parentRef}
      onWheelCapture={event=>{
        if(!resumeReaderScroll(event)||event.ctrlKey||!event.deltaY||!readerSurface(event.target))return;
        explicitDirection(event.deltaY<0?'away':'toward');
      }}
      onPointerDownCapture={event=>{
        if(resumeReaderScroll(event)&&scrollbarPointer(event)){
          // The newest exact reader gesture supersedes an earlier timed wheel/key direction.
          readerDirection.current=undefined;pointerReading.current=true;cancelPendingTail();
        }
      }}
      onTouchStartCapture={event=>{
        if(!resumeReaderScroll(event)||!readerSurface(event.target)||event.touches.length!==1){
          touchReading.current=false;touchOrigin.current=null;return;
        }
        const touch=event.touches[0];
        if(!Number.isFinite(touch.clientY))return;
        readerDirection.current=undefined;touchReading.current=false;
        touchOrigin.current={id:touch.identifier,y:touch.clientY,feed:event.currentTarget};
        cancelPendingTail();
      }}
      onTouchMoveCapture={event=>{
        const start=touchOrigin.current,touch=event.touches[0];
        if(!event.nativeEvent.isTrusted||!start||event.touches.length!==1||touch.identifier!==start.id||
          start.feed!==event.currentTarget||!readerSurface(event.target)||!Number.isFinite(touch.clientY)){
          touchReading.current=false;touchOrigin.current=null;return;
        }
        const dy=touch.clientY-start.y;
        if(Math.abs(dy)<4)return; // distinguish movement from a touch tap
        touchReading.current=true;touchOrigin.current={...start,y:touch.clientY};
        explicitDirection(dy>0?'away':'toward');
      }}
      onKeyDownCapture={event=>{
        if(!resumeReaderScroll(event)||!readerSurface(event.target))return;
        const target=event.target;
        if(target instanceof Element&&target.closest('button,a,input,textarea,select,[contenteditable]'))return;
        const space=event.key===' ';
        if(['Home','PageUp','ArrowUp'].includes(event.key)||(space&&event.shiftKey))explicitDirection('away');
        else if(['End','PageDown','ArrowDown'].includes(event.key)||space)explicitDirection('toward');
      }}
      className="min-h-0 flex-1 overflow-y-auto bg-bg-primary flex flex-col"
      onScroll={(e) => {
        const el = e.currentTarget;
        if(!liveTail()||pinScrollHold.current||pins?.snapshot().jump){shouldAutoScroll.current=false;cancelPendingTail();return;}
        const stamp=measureFeedScroll(el,committedVirtualSize.current);if(!stamp)return;
        shouldAutoScroll.current=followAfterScroll(shouldAutoScroll.current,scrollStamp.current,stamp,activeReaderIntent());
        scrollStamp.current=stamp;
        if(!shouldAutoScroll.current)cancelPendingTail();
        else followTail(); // passive measurement may have moved the existing tail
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
    {ownerSessionId&&messages.length>0&&<div data-latest-messages-controls="true"
      className="flex h-7 shrink-0 items-center justify-end border-t border-border-subtle bg-bg-primary px-6">
      <button ref={latestButton} type="button" onClickCapture={captureLatest} onClick={goLatest}
        className="rounded border border-border-subtle px-2 py-0.5 text-[11px] leading-4 text-text-tertiary hover:text-text-primary focus-visible:outline-2 focus-visible:outline-accent-purple">
        {latestControlLabel}
      </button>
    </div>}
    </>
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

