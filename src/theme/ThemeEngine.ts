/**
 * ThemeEngine - Dynamic Theming, Branding & UI Customization System
 * Task 10: Dynamic Theming, Branding & UI Customization System
 */

import { configManager } from '../config/ConfigManager';
import { ThemeConfig, ThemeTokenConfig } from '../config/types';

export interface TerminalTheme {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selectionBackground: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
}

export interface ResolvedTheme {
  isDark: boolean;
  colors: ThemeTokenConfig['colors'];
  typography: ThemeTokenConfig['typography'];
  spacing: ThemeTokenConfig['spacing'];
  borderRadius: ThemeTokenConfig['borderRadius'];
  animation: ThemeTokenConfig['animation'];
  terminal: TerminalTheme;
}

export class ThemeEngine {
  private static instance: ThemeEngine;
  private currentThemeId: string;
  private currentMode: 'dark' | 'light' | 'high-contrast';
  private customThemes: Map<string, ThemeConfig> = new Map();

  static getInstance(): ThemeEngine {
    if (!ThemeEngine.instance) {
      ThemeEngine.instance = new ThemeEngine();
    }
    return ThemeEngine.instance;
  }

  private constructor() {
    const config = configManager.getSection('themes');
    this.currentThemeId = config.defaultThemeId;
    this.currentMode = this.detectPreferredMode();
    this.listenForOSChanges();
  }

  private detectPreferredMode(): 'dark' | 'light' {
    if (typeof window !== 'undefined') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return 'dark';
  }

  private listenForOSChanges(): void {
    if (typeof window !== 'undefined') {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
        this.currentMode = e.matches ? 'dark' : 'light';
        this.apply();
      });
    }
  }

  getTheme(id?: string): ThemeConfig | undefined {
    const themeId = id || this.currentThemeId;
    return this.customThemes.get(themeId) || this.getBuiltinTheme(themeId);
  }

  private getBuiltinTheme(id: string): ThemeConfig {
    // Return built-in default theme
    return {
      id: 'default',
      name: 'Default',
      modes: {
        dark: {
          colors: {
            primary: '#7C3AED',
            secondary: '#0D9488',
            accent: '#A855F7',
            success: '#10B981',
            warning: '#F59E0B',
            error: '#EF4444',
            background: { base: '#0A0A0B', elevated: '#111113', overlay: '#18181B' },
            text: { primary: '#EDEDED', secondary: '#A1A1AA', tertiary: '#71717A', inverse: '#0A0A0B' },
            border: { subtle: 'rgba(255, 255, 255, 0.05)', focused: 'rgba(124, 58, 237, 0.3)' },
          },
          typography: {
            fontFamily: { ui: 'Geist, Inter, ui-sans-serif, system-ui, sans-serif', code: 'Geist Mono, JetBrains Mono, ui-monospace, monospace', terminal: 'Geist Mono, JetBrains Mono, monospace' },
            fontSize: { xs: '0.75rem', sm: '0.875rem', base: '1rem', lg: '1.125rem', xl: '1.25rem' },
          },
          spacing: { xs: '0.25rem', sm: '0.5rem', md: '1rem', lg: '1.5rem', xl: '2rem' },
          borderRadius: { sm: '0.375rem', md: '0.5rem', lg: '0.75rem', xl: '1rem' },
          animation: { fast: '150ms', normal: '250ms', slow: '350ms' },
        },
        light: {
          colors: {
            primary: '#7C3AED',
            secondary: '#0D9488',
            accent: '#A855F7',
            success: '#10B981',
            warning: '#F59E0B',
            error: '#EF4444',
            background: { base: '#FAFAFA', elevated: '#FFFFFF', overlay: '#F4F4F5' },
            text: { primary: '#18181B', secondary: '#52525B', tertiary: '#A1A1AA', inverse: '#FAFAFA' },
            border: { subtle: 'rgba(0, 0, 0, 0.08)', focused: 'rgba(124, 58, 237, 0.3)' },
          },
          typography: {
            fontFamily: { ui: 'Geist, Inter, ui-sans-serif, system-ui, sans-serif', code: 'Geist Mono, JetBrains Mono, ui-monospace, monospace', terminal: 'Geist Mono, JetBrains Mono, monospace' },
            fontSize: { xs: '0.75rem', sm: '0.875rem', base: '1rem', lg: '1.125rem', xl: '1.25rem' },
          },
          spacing: { xs: '0.25rem', sm: '0.5rem', md: '1rem', lg: '1.5rem', xl: '2rem' },
          borderRadius: { sm: '0.375rem', md: '0.5rem', lg: '0.75rem', xl: '1rem' },
          animation: { fast: '150ms', normal: '250ms', slow: '350ms' },
        },
      },
    };
  }

  getResolvedTheme(mode?: 'dark' | 'light' | 'high-contrast'): ResolvedTheme {
    const themeMode = mode || this.currentMode;
    const theme = this.getTheme();
    const modeKey = themeMode === 'high-contrast' ? 'highContrast' : themeMode;
    const tokens = theme?.modes[modeKey as keyof typeof theme.modes] || theme?.modes.dark || this.getBuiltinTheme('default').modes.dark;

    return {
      isDark: themeMode === 'dark' || themeMode === 'high-contrast',
      colors: tokens.colors,
      typography: tokens.typography,
      spacing: tokens.spacing,
      borderRadius: tokens.borderRadius,
      animation: tokens.animation,
      terminal: this.generateTerminalTheme(tokens),
    };
  }

  private generateTerminalTheme(tokens: ThemeTokenConfig): TerminalTheme {
    const c = tokens.colors;
    return {
      background: c.background.base,
      foreground: c.text.primary,
      cursor: c.accent,
      cursorAccent: c.background.base,
      selectionBackground: c.secondary + '40',
      black: '#1F2937',
      red: c.error,
      green: c.success,
      yellow: c.warning,
      blue: '#3B82F6',
      magenta: c.accent,
      cyan: '#2DD4BF',
      white: '#F9FAFB',
      brightBlack: '#4B5563',
      brightRed: '#F87171',
      brightGreen: '#34D399',
      brightYellow: '#FBBF24',
      brightBlue: '#60A5FA',
      brightMagenta: '#C084FC',
      brightCyan: '#5EEAD4',
      brightWhite: '#ffffff',
    };
  }

  apply(mode?: 'dark' | 'light' | 'high-contrast'): void {
    const theme = this.getResolvedTheme(mode);
    const root = document.documentElement;

    root.style.setProperty('--color-bg-primary', theme.colors.background.base);
    root.style.setProperty('--color-bg-secondary', theme.colors.background.elevated);
    root.style.setProperty('--color-bg-tertiary', theme.colors.background.overlay);
    root.style.setProperty('--color-text-primary', theme.colors.text.primary);
    root.style.setProperty('--color-text-secondary', theme.colors.text.secondary);
    root.style.setProperty('--color-text-tertiary', theme.colors.text.tertiary);
    root.style.setProperty('--color-border-subtle', theme.colors.border.subtle);
    root.style.setProperty('--color-border-focused', theme.colors.border.focused);
    root.style.setProperty('--color-accent-purple', theme.colors.primary);
    root.style.setProperty('--color-accent-teal', theme.colors.secondary);
    root.style.setProperty('--font-sans', theme.typography.fontFamily.ui);
    root.style.setProperty('--font-mono', theme.typography.fontFamily.code);

    root.setAttribute('data-theme', theme.isDark ? 'dark' : 'light');
  }

  setTheme(themeId: string): void {
    this.currentThemeId = themeId;
    this.apply();
  }

  setMode(mode: 'dark' | 'light' | 'high-contrast'): void {
    this.currentMode = mode;
    this.apply();
  }

  registerCustomTheme(theme: ThemeConfig): void {
    this.customThemes.set(theme.id, theme);
  }

  getAllThemes(): Array<{ id: string; name: string }> {
    const builtins = [{ id: 'default', name: 'Default' }];
    const customs = Array.from(this.customThemes.values()).map((t) => ({ id: t.id, name: t.name }));
    return [...builtins, ...customs];
  }
}

export const themeEngine = ThemeEngine.getInstance();
