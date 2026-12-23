


import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { useSettingsStore } from '../../store/useSettingsStore';

interface TipData {
  id: string;
  targetId: string;
  content: string;
  placement: 'top' | 'bottom' | 'left' | 'right';
}

const TIPS: TipData[] = [
  { id: 'tip1', targetId: 'tip-cmd-k', content: 'Find or change the command palette shortcut in Settings → Keyboard Shortcuts', placement: 'top' },
  { id: 'tip2', targetId: 'tip-drag-files', content: 'Drag files here to add them to your conversation', placement: 'top' },
  { id: 'tip3', targetId: 'tip-agents', content: 'Click @ to invoke specialized agents', placement: 'top' }
];

export const TipsManager: React.FC = () => {
  const { shownTips, markTipShown, onboarding_complete } = useSettingsStore();
  const [activeTip, setActiveTip] = useState<TipData | null>(null);
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    if (!onboarding_complete) return;

    // Find the first unshown tip whose target exists
    const unshownTip = TIPS.find(t => !shownTips.includes(t.id));
    if (!unshownTip) {
       setActiveTip(null);
       return;
    }

    const checkElement = () => {
      const el = document.getElementById(unshownTip.targetId);
      if (el) {
        setTargetRect(el.getBoundingClientRect());
        setActiveTip(unshownTip);
      } else {
        setActiveTip(null);
      }
    };

    checkElement();
    const interval = setInterval(checkElement, 500); // Check for visibility/resizing
    window.addEventListener('resize', checkElement);

    return () => {
       clearInterval(interval);
       window.removeEventListener('resize', checkElement);
    };
  }, [shownTips, onboarding_complete]);

  if (!activeTip || !targetRect) return null;

  // Calculate position
  let top = 0;
  let left = 0;
  let transform = '';

  switch (activeTip.placement) {
    case 'top':
      top = targetRect.top - 10;
      left = targetRect.left + targetRect.width / 2;
      transform = 'translate(-50%, -100%)';
      break;
    case 'bottom':
      top = targetRect.bottom + 10;
      left = targetRect.left + targetRect.width / 2;
      transform = 'translate(-50%, 0)';
      break;
    case 'left':
      top = targetRect.top + targetRect.height / 2;
      left = targetRect.left - 10;
      transform = 'translate(-100%, -50%)';
      break;
    case 'right':
      top = targetRect.top + targetRect.height / 2;
      left = targetRect.right + 10;
      transform = 'translate(0, -50%)';
      break;
  }

  // Basic viewport boundary adjustments
  const style: React.CSSProperties = {
    position: 'fixed',
    top,
    left,
    transform,
    zIndex: 9999,
  };

  const tipElement = (
    <AnimatePresence>
      <motion.div
        key={activeTip.id}
        initial={{ opacity: 0, scale: 0.9, y: activeTip.placement === 'top' ? 10 : -10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.9 }}
        style={style}
        className="w-64 bg-bg-secondary border-2 border-accent-purple rounded-xl shadow-xl shadow-accent-purple/10 flex flex-col pointer-events-auto"
      >
        <div className="p-3 text-sm text-text-primary leading-tight">
          {activeTip.content}
        </div>
        <div className="px-3 pb-3 flex justify-end">
          <button
             onClick={() => markTipShown(activeTip.id)}
             className="px-3 py-1 bg-accent-purple hover:bg-accent-purple/90 text-white font-bold rounded-lg text-xs"
          >
             Got it
          </button>
        </div>
        {/* Arrow pointer */}
        {activeTip.placement === 'top' && <div className="absolute left-1/2 bottom-0 w-3 h-3 bg-bg-secondary border-b-2 border-r-2 border-accent-purple -translate-x-1/2 translate-y-1/2 rotate-45" />}
      </motion.div>
    </AnimatePresence>
  );

  return createPortal(tipElement, document.body);
};

