
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type ThemeMode = 'dark' | 'light' | 'system';

export interface AccentColor {
  name: string;
  value: string;
  twClass: string;
}

export const ACCENT_COLORS: AccentColor[] = [
  { name: 'Purple', value: '#7C3AED', twClass: 'purple' },
  { name: 'Teal', value: '#0D9488', twClass: 'teal' },
  { name: 'Blue', value: '#2563EB', twClass: 'blue' },
  { name: 'Rose', value: '#E11D48', twClass: 'rose' },
  { name: 'Amber', value: '#D97706', twClass: 'amber' },
  { name: 'Emerald', value: '#059669', twClass: 'emerald' },
  { name: 'Cyan', value: '#0891B2', twClass: 'cyan' },
  { name: 'Violet', value: '#7C3AED', twClass: 'violet' },
];

interface ThemeState {
  mode: ThemeMode;
  accentColor: string;
  fontSize: 'small' | 'medium' | 'large';
  reducedMotion: boolean;
  setMode: (mode: ThemeMode) => void;
  setAccentColor: (color: string) => void;
  setFontSize: (size: 'small' | 'medium' | 'large') => void;
  setReducedMotion: (reduced: boolean) => void;
  isDark: () => boolean;
}

function getSystemTheme(): boolean {
  if (typeof window === 'undefined') return true;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export const useThemeStore = create<ThemeState>()(
  persist(
    (set, get) => ({
      mode: 'dark',
      accentColor: '#7C3AED',
      fontSize: 'medium',
      reducedMotion: false,
      setMode: (mode) => {
        set({ mode });
        applyTheme(mode, get().accentColor);
      },
      setAccentColor: (color) => {
        set({ accentColor: color });
        applyTheme(get().mode, color);
      },
      setFontSize: (size) => set({ fontSize: size }),
      setReducedMotion: (reduced) => set({ reducedMotion: reduced }),
      isDark: () => {
        const { mode } = get();
        if (mode === 'system') return getSystemTheme();
        return mode === 'dark';
      },
    }),
    {
      name: 'manus-theme',
      onRehydrateStorage: () => (state) => {
        if (state) {
          applyTheme(state.mode, state.accentColor);
        }
      },
    }
  )
);

export function applyTheme(mode: ThemeMode, accentColor: string) {
  const isDark = mode === 'system'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : mode === 'dark';

  const root = document.documentElement;

  if (isDark) {
    root.style.setProperty('--color-bg-primary', '#0A0A0B');
    root.style.setProperty('--color-bg-secondary', '#111113');
    root.style.setProperty('--color-bg-tertiary', '#18181B');
    root.style.setProperty('--color-text-primary', '#EDEDED');
    root.style.setProperty('--color-text-secondary', '#A1A1AA');
    root.style.setProperty('--color-text-tertiary', '#71717A');
    root.style.setProperty('--color-border-subtle', 'rgba(255, 255, 255, 0.05)');
    root.style.setProperty('--color-border-focused', `${accentColor}4D`);
  } else {
    root.style.setProperty('--color-bg-primary', '#FAFAFA');
    root.style.setProperty('--color-bg-secondary', '#FFFFFF');
    root.style.setProperty('--color-bg-tertiary', '#F4F4F5');
    root.style.setProperty('--color-text-primary', '#18181B');
    root.style.setProperty('--color-text-secondary', '#52525B');
    root.style.setProperty('--color-text-tertiary', '#A1A1AA');
    root.style.setProperty('--color-border-subtle', 'rgba(0, 0, 0, 0.08)');
    root.style.setProperty('--color-border-focused', `${accentColor}4D`);
  }

  root.style.setProperty('--color-accent-purple', accentColor);
  root.style.setProperty('--color-accent-teal', isDark ? '#14B8A6' : '#0D9488');

  // Update data attribute for CSS selection
  root.setAttribute('data-theme', isDark ? 'dark' : 'light');
}

// Listen for system theme changes
if (typeof window !== 'undefined') {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    const store = useThemeStore.getState();
    if (store.mode === 'system') {
      applyTheme('system', store.accentColor);
    }
  });
}
