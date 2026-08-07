import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export type AgentProfileId = 'auto' | 'researcher' | 'coder' | 'reviewer' | 'debugger' | string;

export interface AgentProfile {
  id: AgentProfileId;
  name: string;
  description: string;
  instructions: string;
  defaultMode: 'auto' | 'research' | 'build' | 'debug' | 'review';
  defaultContext: string[];
  isBuiltIn?: boolean;
}

interface AgentProfileState {
  profiles: AgentProfile[];
  activeProfileId: AgentProfileId;
  setActiveProfileId: (id: AgentProfileId) => void;
  upsertProfile: (profile: AgentProfile) => void;
  deleteProfile: (id: AgentProfileId) => void;
}

export const BUILT_IN_AGENT_PROFILES: AgentProfile[] = [
  {
    id: 'auto',
    name: 'Auto Pilot',
    description: 'Balances planning, execution, verification, and concise handoff.',
    instructions: 'Choose the best strategy. Keep edits scoped, explain decisions briefly, and verify with the strongest available checks.',
    defaultMode: 'auto',
    defaultContext: ['workspace', 'code', 'terminal', 'visual'],
    isBuiltIn: true,
  },
  {
    id: 'researcher',
    name: 'Researcher',
    description: 'Evidence-first research with source comparison and synthesis.',
    instructions: 'Gather evidence, compare sources, cite uncertainty, summarize tradeoffs, and recommend concrete next steps.',
    defaultMode: 'research',
    defaultContext: ['workspace', 'web'],
    isBuiltIn: true,
  },
  {
    id: 'coder',
    name: 'Coder',
    description: 'Implementation-focused agent for scoped production changes.',
    instructions: 'Inspect relevant code, implement root-cause fixes, keep changes minimal, and validate with lint/build/tests.',
    defaultMode: 'build',
    defaultContext: ['workspace', 'code', 'terminal', 'visual'],
    isBuiltIn: true,
  },
  {
    id: 'reviewer',
    name: 'Reviewer',
    description: 'Finds correctness, UX, security, and maintainability risks.',
    instructions: 'Prioritize concrete defects, missing tests, regressions, security issues, and actionable remediation steps.',
    defaultMode: 'review',
    defaultContext: ['workspace', 'code', 'visual'],
    isBuiltIn: true,
  },
  {
    id: 'debugger',
    name: 'Debugger',
    description: 'Systematic reproduction, diagnosis, and regression prevention.',
    instructions: 'Reproduce the failure, isolate root cause, apply the smallest durable fix, and add or run regression checks.',
    defaultMode: 'debug',
    defaultContext: ['workspace', 'code', 'terminal'],
    isBuiltIn: true,
  },
];

export const useAgentProfileStore = create<AgentProfileState>()(
  persist(
    (set) => ({
      profiles: BUILT_IN_AGENT_PROFILES,
      activeProfileId: 'auto',
      setActiveProfileId: (id) => set({ activeProfileId: id }),
      upsertProfile: (profile) =>
        set((state) => ({
          profiles: [
            ...state.profiles.filter((item) => item.id !== profile.id),
            profile,
          ],
        })),
      deleteProfile: (id) =>
        set((state) => {
          const profile = state.profiles.find((item) => item.id === id);
          if (profile?.isBuiltIn) return state;
          return {
            profiles: state.profiles.filter((item) => item.id !== id),
            activeProfileId: state.activeProfileId === id ? 'auto' : state.activeProfileId,
          };
        }),
    }),
    {
      name: 'manus-agent-profiles',
      storage: createJSONStorage(() => localStorage),
    }
  )
);
