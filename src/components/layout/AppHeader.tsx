import React from 'react';

interface AppHeaderProps {
  /**
   * Global controls (theme, notifications, approvals, settings). They live here
   * rather than in a floating overlay so they can never sit on top of the
   * composer's send button at narrow window widths.
   */
  actions?: React.ReactNode;
}

export const AppHeader: React.FC<AppHeaderProps> = ({ actions }) => {
  return (
    <header aria-label="Manus controls"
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
      </div>
    </header>
  );
};
