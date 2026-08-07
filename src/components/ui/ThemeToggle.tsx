
import React from 'react';
import { Sun, Moon, Monitor } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useThemeStore, ThemeMode } from '../../store/useThemeStore';

export const ThemeToggle: React.FC<{ size?: 'sm' | 'md' | 'lg' }> = ({ size = 'md' }) => {
  const { mode, setMode, isDark } = useThemeStore();

  const modes: { id: ThemeMode; icon: typeof Sun; label: string }[] = [
    { id: 'light', icon: Sun, label: 'Light' },
    { id: 'dark', icon: Moon, label: 'Dark' },
    { id: 'system', icon: Monitor, label: 'Auto' },
  ];

  const sizeClasses = {
    sm: 'p-1.5 rounded-lg',
    md: 'p-2 rounded-xl',
    lg: 'p-2.5 rounded-xl',
  };

  const iconSizes = {
    sm: 14,
    md: 16,
    lg: 20,
  };

  return (
    <div className="flex items-center gap-1 bg-bg-tertiary rounded-xl p-1 border border-border-subtle">
      {modes.map(({ id, icon: Icon, label }) => (
        <button
          key={id}
          onClick={() => setMode(id)}
          className={`
            relative ${sizeClasses[size]} transition-all duration-200
            ${mode === id ? 'text-text-primary' : 'text-text-tertiary hover:text-text-secondary'}
          `}
          title={label}
        >
          {mode === id && (
            <motion.div
              layoutId="theme-toggle-bg"
              className="absolute inset-0 bg-accent-purple/20 rounded-lg border border-accent-purple/30"
              transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            />
          )}
          <span className="relative z-10">
            <Icon size={iconSizes[size]} />
          </span>
        </button>
      ))}
    </div>
  );
};

export const ThemeToggleSimple: React.FC = () => {
  const { mode, setMode, isDark } = useThemeStore();

  const toggle = () => {
    if (mode === 'dark') setMode('light');
    else if (mode === 'light') setMode('system');
    else setMode('dark');
  };

  return (
    <button
      onClick={toggle}
      className="p-2 rounded-xl text-text-tertiary hover:text-text-secondary hover:bg-hover-overlay transition-all"
      title={`Theme: ${mode}`}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={mode}
          initial={{ y: -10, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 10, opacity: 0 }}
          transition={{ duration: 0.15 }}
        >
          {mode === 'dark' && <Moon size={16} />}
          {mode === 'light' && <Sun size={16} />}
          {mode === 'system' && <Monitor size={16} />}
        </motion.div>
      </AnimatePresence>
    </button>
  );
};
