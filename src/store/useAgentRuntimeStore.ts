import { create } from 'zustand';

// Readiness is only a UI hand-off signal, never a persisted permission.
export const useAgentRuntimeStore = create<{ ready: boolean }>()(() => ({ ready: false }));
