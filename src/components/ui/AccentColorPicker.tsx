
import React from 'react';
import { motion } from 'motion/react';
import { Palette, Check } from 'lucide-react';
import { useThemeStore, ACCENT_COLORS } from '../../store/useThemeStore';

export const AccentColorPicker: React.FC<{ size?: 'sm' | 'md' }> = ({ size = 'md' }) => {
  const { accentColor, setAccentColor } = useThemeStore();

  const sizes = {
    sm: { container: 'gap-1', button: 'w-5 h-5' },
    md: { container: 'gap-1.5', button: 'w-7 h-7' },
  };

  return (
    <div className={`flex items-center ${sizes[size].container}`}>
      {ACCENT_COLORS.map((color) => (
        <button
          key={color.value}
          onClick={() => setAccentColor(color.value)}
          className={`
            ${sizes[size].button} rounded-full transition-all duration-200 relative
            ${accentColor === color.value ? 'ring-2 ring-offset-1 ring-offset-bg-secondary ring-white scale-110' : 'hover:scale-105'}
          `}
          style={{ backgroundColor: color.value }}
          title={color.name}
        >
          {accentColor === color.value && (
            <motion.div
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              className="absolute inset-0 flex items-center justify-center"
            >
              <Check size={size === 'sm' ? 10 : 14} className="text-white drop-shadow" />
            </motion.div>
          )}
        </button>
      ))}
    </div>
  );
};

export const AccentColorSetting: React.FC = () => {
  const { accentColor, setAccentColor } = useThemeStore();

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Palette size={16} className="text-accent-purple" />
        <span className="text-sm font-medium text-text-primary">Accent Color</span>
      </div>
      <div className="flex items-center gap-3">
        <div className="flex gap-2 flex-wrap">
          {ACCENT_COLORS.map((color) => (
            <button
              key={color.value}
              onClick={() => setAccentColor(color.value)}
              className={`
                w-10 h-10 rounded-xl transition-all duration-200 relative border-2
                ${accentColor === color.value
                  ? 'border-white shadow-lg scale-105'
                  : 'border-transparent hover:border-white/30 hover:scale-105'
                }
              `}
              style={{ backgroundColor: color.value }}
              title={color.name}
            >
              {accentColor === color.value && (
                <motion.div
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  className="absolute inset-0 flex items-center justify-center"
                >
                  <Check size={16} className="text-white drop-shadow-lg" />
                </motion.div>
              )}
            </button>
          ))}
        </div>
      </div>
      <p className="text-[11px] text-text-tertiary">Choose the primary accent color used throughout the interface.</p>
    </div>
  );
};

export default AccentColorPicker;
