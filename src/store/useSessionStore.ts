import { create } from 'zustand';
import type { Session, AgentSkill } from '../types';

interface SessionState {
  sessions: Session[];
  activeSession: string | null;
  isAgentRunning: boolean;
  pendingApproval: any | null;
  isSidebarCollapsed: boolean;
  isStorageOpen: boolean;

  createSession: () => Promise<string>;
  deleteSession: (id: string) => void;
  setActiveSession: (id: string) => void;
  addMessage: (sessionId: string, content: string) => void;
  updateArtifact: (sessionId: string, artifact: any) => void;
  runAgent: (sessionId: string, skill?: AgentSkill) => Promise<void>;
  stopAgent: () => void;
  setPendingApproval: (approval: any | null) => void;
  approveToolCall: () => void;
  denyToolCall: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setIsStorageOpen: (open: boolean) => void;
}

export const useSessionStore = create<SessionState>((set, get) => ({
  sessions: [],
  activeSession: null,
  isAgentRunning: false,
  pendingApproval: null,
  isSidebarCollapsed: false,
  isStorageOpen: false,

  createSession: async () => {
    const id = `session_${Date.now()}`;
    const session: Session = {
      id,
      title: 'New Session',
      messages: [],
      status: 'idle',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    set((state) => ({ sessions: [...state.sessions, session], activeSession: id }));
    return id;
  },

  deleteSession: (id) => {
    set((state) => {
      const sessions = state.sessions.filter((s) => s.id !== id);
      return {
        sessions,
        activeSession: state.activeSession === id ? (sessions[0]?.id || null) : state.activeSession,
      };
    });
  },

  setActiveSession: (id) => set({ activeSession: id }),

  addMessage: (sessionId, content) => {
    set((state) => ({
      sessions: state.sessions.map((s) =>
        s.id === sessionId
          ? { ...s, messages: [...s.messages, { id: `msg_${Date.now()}`, role: 'user', content, createdAt: Date.now() }] }
          : s
      ),
    }));
  },

  updateArtifact: () => {},

  runAgent: async (sessionId) => {
    set({ isAgentRunning: true });
    await new Promise((r) => setTimeout(r, 1000));
    set({ isAgentRunning: false });
  },

  stopAgent: () => set({ isAgentRunning: false }),

  setPendingApproval: (approval) => set({ pendingApproval: approval }),
  approveToolCall: () => set({ pendingApproval: null }),
  denyToolCall: () => set({ pendingApproval: null }),

  setSidebarCollapsed: (collapsed) => set({ isSidebarCollapsed: collapsed }),
  setIsStorageOpen: (open) => set({ isStorageOpen: open }),
}));
