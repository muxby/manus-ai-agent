
import React, { useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Pencil, Copy, Download, Trash2, Star, FolderInput } from 'lucide-react';

interface ContextMenuAction {
  id: string;
  label: string;
  icon: React.ReactNode;
  danger?: boolean;
  description?:string;
}

interface ContextMenuProps {
  x: number;
  y: number;
  visible: boolean;
  showFolderAction?:boolean;
  onClose: () => void;
  onAction: (actionId: string) => void;
}

const ACTIONS: ContextMenuAction[] = [
  { id: 'favorite', label: 'Toggle Favorite', icon: <Star size={14} /> },
  { id: 'rename', label: 'Rename', icon: <Pencil size={14} /> },
  { id: 'duplicate', label: 'New empty copy', icon: <Copy size={14} />, description:'Copy the title and tags into a new empty session, not messages or tasks.' },
  { id: 'export', label: 'Export', icon: <Download size={14} /> },
  { id: 'delete', label: 'Delete', icon: <Trash2 size={14} />, danger: true },
];

export const SessionContextMenu: React.FC<ContextMenuProps> = ({ x, y, visible, showFolderAction=false, onClose, onAction }) => {
  const ref = useRef<HTMLDivElement>(null);
  const actions:ContextMenuAction[]=showFolderAction?[...ACTIONS.slice(0,-1),{id:'folder',label:'Move to folder',icon:<FolderInput size={14}/>},ACTIONS[ACTIONS.length-1]]:ACTIONS;

  useEffect(() => {
    if (!visible) return;
    const handleClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [visible, onClose]);

  // Adjust position to stay within viewport
  const adjustedStyle = useMemo(() => {
    const menuWidth = 180;
    const menuHeight = actions.length * 36 + 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    return {
      left: Math.min(x, vw - menuWidth - 8),
      top: Math.min(y, vh - menuHeight - 8),
    };
  }, [x, y, actions.length]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          ref={ref}
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          transition={{ duration: 0.1 }}
          className="fixed z-[100] bg-bg-tertiary border border-border-subtle rounded-lg shadow-xl py-1 min-w-[160px]"
          style={adjustedStyle}
        >
          {actions.map(action => (
            <button
              key={action.id}
              title={action.description}
              onClick={() => { onAction(action.id); onClose(); }}
              className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium transition-colors ${
                action.danger
                  ? 'text-red-400 hover:bg-red-500/10'
                  : 'text-text-secondary hover:bg-hover-overlay'
              }`}
            >
              {action.icon}
              {action.label}
            </button>
          ))}
        </motion.div>
      )}
    </AnimatePresence>
  );
};

function useMemo<T>(fn: () => T, deps: any[]): T {
  return React.useMemo(fn, deps);
}
