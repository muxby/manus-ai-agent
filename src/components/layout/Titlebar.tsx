
import React from 'react';
import { Minus, Square, X } from 'lucide-react';
import { invoke } from '../../lib/tauri';

export const Titlebar: React.FC = () => {
  const handleMinimize = () => invoke('app_minimize').catch(() => {});
  const handleMaximize = () => invoke('app_toggle_maximize').catch(() => {});
  const handleClose = () => invoke('app_close').catch(() => {});

  return (
    <div
      data-tauri-drag-region
      className="h-12 bg-[#111113] border-b border-gray-700/50 flex items-center justify-between px-4 select-none"
    >
      <div className="flex items-center gap-3 pointer-events-none" data-tauri-drag-region>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
          <path
            d="M4 20L12 4L20 20"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-purple-500"
          />
        </svg>
        <span className="text-[11px] font-bold uppercase tracking-widest text-gray-500">
          Manus Agent
        </span>
      </div>

      <div className="flex items-center gap-1">
        <button
          onClick={handleMinimize}
          className="p-1.5 hover:bg-gray-700/50 rounded transition-all text-gray-500 hover:text-gray-300"
        >
          <Minus size={14} />
        </button>
        <button
          onClick={handleMaximize}
          className="p-1.5 hover:bg-gray-700/50 rounded transition-all text-gray-500 hover:text-gray-300"
        >
          <Square size={12} />
        </button>
        <button
          onClick={handleClose}
          className="p-1.5 hover:bg-red-500/80 hover:text-white rounded transition-all text-gray-500"
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
};

