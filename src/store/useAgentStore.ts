


import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { revokeSessionAttachments } from '../tools/attachments';
import { revokeWorkspace } from '../tools/workspace';
import { disconnectOutputFolder } from '../tools/workspace/output';
import { sessionHasPendingTasks, useTaskQueueStore } from './useTaskQueueStore';
import { useTranscriptStore } from './useTranscriptStore';
import { useWorkspaceIndexStore } from './useWorkspaceIndexStore';

export interface AgentSession {
  id: string;
  title: string;
  status: 'idle' | 'running' | 'completed' | 'failed';
  timestamp: number;
  tags?: string[];
  favorite?: boolean;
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
  toggleSessionFavorite: (id: string) => void;
  deleteSession: (id: string) => 'deleted' | 'busy' | 'missing';
  setCurrentSession: (id: string) => void;
  updateStatus: (status: AgentState['status']) => void;
}

export const useAgentStore = create<AgentState>()(
  persist(
    (set, get) => ({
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
      toggleSessionFavorite: (id) => set((state) => ({
        sessions: state.sessions.map(s => s.id === id ? { ...s, favorite: !s.favorite } : s)
      })),
      deleteSession: (id) => {
        const target = get().sessions.find(session => session.id === id);
        if (!target) return 'missing';
        const queue = useTaskQueueStore.getState();
        if (target.status === 'running' || sessionHasPendingTasks(queue.tasks, id)) return 'busy';
        useTranscriptStore.getState().clearSessionTranscript(id);
        useWorkspaceIndexStore.getState().removeDocument(`session:${id}`);
        queue.clearSessionTasks(id);
        revokeSessionAttachments(id);
        revokeWorkspace(id);
        void disconnectOutputFolder(id).catch(() => { /* native selection also ends when the app exits */ });
        set((state) => ({
          sessions: state.sessions.filter(s => s.id !== id),
          currentSessionId: state.currentSessionId === id ? null : state.currentSessionId,
        }));
        return 'deleted';
      },
      setCurrentSession: (id) => set({ currentSessionId: id }),
      updateStatus: (status) => set({ status: status }),
    }),
    {
      name: 'manus-agent-store',
      storage: createJSONStorage(() => localStorage),
      merge: (saved, current) => {
        const previous = saved as Partial<AgentState> | undefined;
        return {
          ...current,
          sessions: (Array.isArray(previous?.sessions) ? previous.sessions : current.sessions)
            .map(session => session.status === 'running' ? { ...session, status: 'failed' } : session),
          currentSessionId: typeof previous?.currentSessionId === 'string' ? previous.currentSessionId : null,
        };
      },
      partialize: (state) => ({
        sessions: state.sessions,
        currentSessionId: state.currentSessionId,
      }),
    }
  )
);
