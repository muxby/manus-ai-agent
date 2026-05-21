


import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { listen } from '../../lib/tauri';
import { AnnotatedElement } from './BrowserAnnotationOverlay';

// This component is intended to be rendered in a transparent, click-through Tauri window
// tauri::WindowBuilder with transparent: true, decorations: false, always_on_top: true

interface ActionPayload {
  action: string;
  description: string;
  element?: AnnotatedElement;
  mousePosition?: { x: number; y: number };
}

export const ScreenAnnotationOverlay: React.FC = () => {
  const [currentAction, setCurrentAction] = useState<ActionPayload | null>(null);
  const [mouseTrail, setMouseTrail] = useState<{x: number, y: number}[]>([]);

  useEffect(() => {
    // Listen for computer_use:action events from the agent
    const unlisten = listen('computer_use:action', (e: any) => {
      const payload = e.payload as ActionPayload;
      setCurrentAction(payload);

      if (payload.mousePosition) {
        setMouseTrail(prev => [...prev.slice(-10), payload.mousePosition!]);
      }
    });

    return () => {
      unlisten.then((fn: any) => fn());
    };
  }, []);

  if (!currentAction) return null;

  return (
    <div className="fixed inset-0 pointer-events-none z-[9999]">
      {/* Element Box Overlay */}
      <AnimatePresence>
        {currentAction.element && (
          <motion.div
            initial={{ scale: 1.2, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute border-4 border-emerald-500 rounded-sm shadow-[0_0_15px_rgba(16,185,129,0.5)] transition-all duration-300"
            style={{
              left: currentAction.element.x,
              top: currentAction.element.y,
              width: currentAction.element.width,
              height: currentAction.element.height,
            }}
          >
            <div className="absolute -top-10 left-1/2 transform -translate-x-1/2 bg-emerald-500 text-white px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider whitespace-nowrap shadow-lg">
               {currentAction.description}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Simulated Mouse Cursor & Trail */}
      {currentAction.mousePosition && (
        <>
          <svg className="absolute inset-0 w-full h-full pointer-events-none">
            <polyline
              points={mouseTrail.map(p => `${p.x},${p.y}`).join(' ')}
              fill="none"
              stroke="rgba(16, 185, 129, 0.4)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <motion.div
            className="absolute w-4 h-4 rounded-full bg-emerald-500/50 border-2 border-emerald-400 transform -translate-x-1/2 -translate-y-1/2"
            animate={{
              x: currentAction.mousePosition.x,
              y: currentAction.mousePosition.y,
              scale: [1, 1.5, 1]
            }}
            transition={{ duration: 0.2 }}
          />
        </>
      )}

      {/* Global Status Banner (Floating at top) */}
      <div className="absolute top-4 left-1/2 transform -translate-x-1/2 bg-black/80 backdrop-blur text-white px-6 py-3 rounded-2xl shadow-2xl flex items-center gap-4">
        <div className="w-3 h-3 rounded-full bg-emerald-500 animate-pulse" />
        <span className="font-mono text-sm tracking-wide">
          {currentAction.description || 'Agent observing screen...'}
        </span>
      </div>
    </div>
  );
};

