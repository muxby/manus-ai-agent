
import React, { useEffect, useState } from 'react';
import { Minus, Square, X } from 'lucide-react';
import {
  closeDesktopWindow,
  isTauriRuntime,
  minimizeDesktopWindow,
  startDesktopWindowDrag,
  toggleMaximizeDesktopWindow,
} from '../../lib/desktopWindow';

interface TitlebarProps {
  /**
   * Global controls (theme, notifications, approvals, settings). They live here
   * rather than in a floating overlay so they can never sit on top of the
   * composer's send button at narrow window widths.
   */
  actions?: React.ReactNode;
}

export const Titlebar: React.FC<TitlebarProps> = ({ actions }) => {
  const [isDesktop, setIsDesktop] = useState(false);

  useEffect(() => {
    setIsDesktop(isTauriRuntime());
  }, []);

  const handleDragStart = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!isDesktop) return;
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('button, input, a, [role="button"]')) return;
    startDesktopWindowDrag().catch((error) => {
      console.warn('Window drag failed', error);
    });
  };

  const handleMinimize = () => minimizeDesktopWindow().catch((error) => {
    console.warn('Window minimize failed', error);
  });
  const handleMaximize = () => toggleMaximizeDesktopWindow().catch((error) => {
    console.warn('Window maximize failed', error);
  });
  const handleClose = () => closeDesktopWindow().catch((error) => {
    console.warn('Window close failed', error);
  });

  return (
    <div
      {...(isDesktop ? { 'data-tauri-drag-region': true } : {})}
      onMouseDown={handleDragStart}
      className="h-11 shrink-0 bg-bg-secondary border-b border-border-subtle flex items-center justify-between gap-4 pl-4 pr-2 select-none"
    >
      <div className="flex items-center gap-2.5 pointer-events-none">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M4 20L12 4L20 20"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-accent-purple"
          />
        </svg>
        <span className="text-[11px] font-semibold uppercase tracking-widest text-text-tertiary">
          Manus Agent
        </span>
      </div>

      <div className="flex items-center gap-1">
        {actions}

        {isDesktop && (
          <>
            <div className="mx-1 h-5 w-px bg-border-subtle" aria-hidden="true" />
            <button
              onClick={handleMinimize}
              className="p-1.5 rounded-md text-text-tertiary transition-colors hover:bg-hover-overlay hover:text-text-primary"
              aria-label="Minimize window"
              type="button"
            >
              <Minus size={14} />
            </button>
            <button
              onClick={handleMaximize}
              className="p-1.5 rounded-md text-text-tertiary transition-colors hover:bg-hover-overlay hover:text-text-primary"
              aria-label="Maximize window"
              type="button"
            >
              <Square size={12} />
            </button>
            <button
              onClick={handleClose}
              className="p-1.5 rounded-md text-text-tertiary transition-colors hover:bg-red-500 hover:text-white"
              aria-label="Close window"
              type="button"
            >
              <X size={14} />
            </button>
          </>
        )}
      </div>
    </div>
  );
};
