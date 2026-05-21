


import { create } from 'zustand';

export interface AgentSession {
  id: string;
  title: string;
  status: 'idle' | 'running' | 'completed' | 'failed';
  timestamp: number;
  tags?: string[];
}

interface AgentState {
  view: 'workspace' | 'settings' | 'plugins' | 'workflows' | 'history' | 'onboarding';
  sessions: AgentSession[];
  currentSessionId: string | null;
  status: 'idle' | 'thinking' | 'acting' | 'waiting';
  setView: (view: 'workspace' | 'settings' | 'plugins' | 'workflows' | 'history' | 'onboarding') => void;
  addSession: (session: AgentSession) => void;
  updateSession: (id: string, updates: Partial<AgentSession>) => void;
  updateSessionTags: (id: string, tags: string[]) => void;
  deleteSession: (id: string) => void;
  setCurrentSession: (id: string) => void;
  updateStatus: (status: AgentState['status']) => void;
}

export const useAgentStore = create<AgentState>((set) => ({
  view: 'workspace',
  sessions: [],
  currentSessionId: null,
  status: 'idle',
  setView: (view) => set({ view }),
  addSession: (session) => set((state) => ({ sessions: [session, ...state.sessions] })),
  updateSession: (id, updates) => set((state) => ({
    sessions: state.sessions.map(s => s.id === id ? { ...s, ...updates } : s)
  })),
  updateSessionTags: (id, tags) => set((state) => ({
    sessions: state.sessions.map(s => s.id === id ? { ...s, tags } : s)
  })),
  deleteSession: (id) => set((state) => ({
    sessions: state.sessions.filter(s => s.id !== id),
    currentSessionId: state.currentSessionId === id ? null : state.currentSessionId,
  })),
  setCurrentSession: (id) => set({ currentSessionId: id }),
  updateStatus: (status) => set({ status: status }),
}));

