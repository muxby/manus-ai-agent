


import { create } from 'zustand';

interface UIState {
  sidebarWidth: number;
  toolsPanelWidth: number;
  sidebarCollapsed: boolean;
  toolsPanelVisible: boolean;
  commandPaletteOpen: boolean;
  setSidebarWidth: (width: number) => void;
  setToolsPanelWidth: (width: number) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setToolsPanelVisible: (visible: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
}

export const useUIStore = create<UIState>((set) => ({
  sidebarWidth: 260,
  toolsPanelWidth: 380,
  sidebarCollapsed: false,
  toolsPanelVisible: true,
  commandPaletteOpen: false,
  setSidebarWidth: (width) => set({ sidebarWidth: width }),
  setToolsPanelWidth: (width) => set({ toolsPanelWidth: width }),
  setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
  setToolsPanelVisible: (visible) => set({ toolsPanelVisible: visible }),
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
}));

