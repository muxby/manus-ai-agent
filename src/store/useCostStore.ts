import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { normalizeApiFeeBasis, validTokenCount, type ApiFeeBasis, type TokenCountBasis } from '../lib/recordedUsage';

export interface CostRecord {
  id: string;
  sessionId: string;
  provider: string;
  model: string;
  promptTokens: number | null;
  completionTokens: number | null;
  // Retained legacy numeric estimates remain untouched. New unpriced records
  // use null; never infer a monetary cost from a model name alone.
  estimatedCostUsd: number | null;
  apiFeeBasis?: ApiFeeBasis;
  tokenCountBasis?: TokenCountBasis;
  createdAt: number;
}

interface CostState {
  records: CostRecord[];
  addRecord: (record: Omit<CostRecord, 'id' | 'createdAt' | 'estimatedCostUsd'>) => string;
  clearSessionCosts: (sessionId: string) => void;
  clearAllCosts: () => void;
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export const useCostStore = create<CostState>()(
  persist(
    (set) => ({
      records: [],
      addRecord: (record) => {
        const id = `cost_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const apiFeeBasis = normalizeApiFeeBasis(record.provider, record.apiFeeBasis);
        const estimatedCostUsd = apiFeeBasis === 'verified-loopback-ollama' ? 0 : null;
        set((state) => ({
          records: [
            { ...record, id, apiFeeBasis, estimatedCostUsd,
              promptTokens:validTokenCount(record.promptTokens), completionTokens:validTokenCount(record.completionTokens),
              createdAt: Date.now() },
            ...state.records,
          ].slice(0, 500),
        }));
        return id;
      },
      clearSessionCosts: (sessionId) =>
        set((state) => ({ records: state.records.filter((record) => record.sessionId !== sessionId) })),
      clearAllCosts: () => set({ records: [] }),
    }),
    {
      name: 'manus-cost-store',
      storage: createJSONStorage(() => localStorage),
    }
  )
);
