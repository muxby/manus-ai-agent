import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export type ApprovalStatus = 'pending' | 'approved' | 'denied' | 'expired';

export interface ApprovalRequest {
  id: string;
  sessionId?: string;
  actionDescription: string;
  breakpointType?: string;
  context?: unknown;
  status: ApprovalStatus;
  createdAt: number;
  resolvedAt?: number;
}

interface ApprovalState {
  requests: ApprovalRequest[];
  addRequest: (request: Omit<ApprovalRequest, 'status' | 'createdAt'>) => void;
  resolveRequest: (id: string, status: ApprovalStatus) => void;
  clearResolved: () => void;
}

export const useApprovalStore = create<ApprovalState>()(
  persist(
    (set) => ({
      requests: [],
      addRequest: (request) =>
        set((state) => ({
          requests: [
            {
              ...request,
              status: 'pending' as const,
              createdAt: Date.now(),
            },
            ...state.requests.filter((item) => item.id !== request.id),
          ].slice(0, 100),
        })),
      resolveRequest: (id, status) =>
        set((state) => ({
          requests: state.requests.map((request) =>
            request.id === id
              ? { ...request, status, resolvedAt: Date.now() }
              : request
          ),
        })),
      clearResolved: () =>
        set((state) => ({
          requests: state.requests.filter((request) => request.status === 'pending'),
        })),
    }),
    {
      name: 'manus-approval-store',
      storage: createJSONStorage(() => localStorage),
    }
  )
);
