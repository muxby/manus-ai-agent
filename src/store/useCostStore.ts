import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export interface CostRecord {
  id: string;
  sessionId: string;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number;
  createdAt: number;
}

interface CostState {
  records: CostRecord[];
  addRecord: (record: Omit<CostRecord, 'id' | 'createdAt' | 'estimatedCostUsd'>) => string;
  clearSessionCosts: (sessionId: string) => void;
  clearAllCosts: () => void;
}

const MODEL_PRICES_PER_1K: Record<string, { prompt: number; completion: number }> = {
  'claude-3-5-sonnet-20241022': { prompt: 0.003, completion: 0.015 },
  'claude-3-opus': { prompt: 0.015, completion: 0.075 },
  'gpt-4o': { prompt: 0.005, completion: 0.015 },
  'gpt-4-turbo': { prompt: 0.01, completion: 0.03 },
  'gpt-4o-mini': { prompt: 0.00015, completion: 0.0006 },
  'gemini-2.0-flash-exp': { prompt: 0.000075, completion: 0.0003 },
  'gemini-1.5-pro': { prompt: 0.00125, completion: 0.005 },
  'gemini-1.5-flash': { prompt: 0.000075, completion: 0.0003 },
};

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function estimateCostUsd(model: string, promptTokens: number, completionTokens: number): number {
  const prices = MODEL_PRICES_PER_1K[model] || { prompt: 0.001, completion: 0.002 };
  return Number(((promptTokens / 1000) * prices.prompt + (completionTokens / 1000) * prices.completion).toFixed(6));
}

export const useCostStore = create<CostState>()(
  persist(
    (set) => ({
      records: [],
      addRecord: (record) => {
        const id = `cost_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const estimatedCostUsd = estimateCostUsd(record.model, record.promptTokens, record.completionTokens);
        set((state) => ({
          records: [
            { ...record, id, estimatedCostUsd, createdAt: Date.now() },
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
