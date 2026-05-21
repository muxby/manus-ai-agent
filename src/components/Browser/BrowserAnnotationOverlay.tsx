


import React, { useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';

export interface AnnotatedElement {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  action: 'click' | 'read' | 'type' | 'hover';
  color?: string;
}

interface BrowserAnnotationOverlayProps {
  elements: AnnotatedElement[];
  onElementClick?: (element: AnnotatedElement) => void;
  width?: number;
  height?: number;
}

const ACTION_COLORS = {
  click: '#ef4444', // red-500
  read: '#3b82f6',  // blue-500
  type: '#10b981',  // emerald-500
  hover: '#f59e0b', // amber-500
};

export const BrowserAnnotationOverlay: React.FC<BrowserAnnotationOverlayProps> = ({
  elements,
  onElementClick,
  width = 800,
  height = 600
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Clear canvas
    ctx.clearRect(0, 0, width, height);

    elements.forEach((el) => {
      const color = el.color || ACTION_COLORS[el.action] || '#8b5cf6';

      // Draw pulsing rectangle outline
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.setLineDash([5, 5]);
      ctx.strokeRect(el.x, el.y, el.width, el.height);
      ctx.setLineDash([]); // Reset line dash
    });
  }, [elements, width, height]);

  return (
    <div className="absolute inset-0 z-50 pointer-events-none" style={{ width, height }}>
      <canvas
        ref={canvasRef}
        width={width}
        height={height}
        className="absolute inset-0"
      />

      {/* HTML overlay for interactive and animated parts */}
      <AnimatePresence>
        {elements.map((el) => {
          const color = el.color || ACTION_COLORS[el.action] || '#8b5cf6';
          return (
            <motion.div
              key={el.id}
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 300, damping: 20 }}
              className="absolute pointer-events-auto cursor-crosshair transform -translate-x-1/2 -translate-y-full"
              style={{
                left: el.x + el.width / 2,
                top: el.y - 8, // Offset slightly above the bounding box
              }}
              onClick={() => onElementClick?.(el)}
            >
              <div
                className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-white shadow-lg rounded-full animate-bounce-slight"
                style={{ backgroundColor: color }}
              >
                {el.label}
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};

