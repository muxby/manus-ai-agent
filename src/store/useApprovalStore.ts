import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { isResolvedLegacyRecord, mayAppendLegacyRecord, newLegacyApprovalRecord } from '../lib/legacyApprovalHistory';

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
  addRequest: (request: Pick<ApprovalRequest, 'id' | 'sessionId' | 'breakpointType'>) => void;
  clearResolved: () => void;
}

export const useApprovalStore = create<ApprovalState>()(
  persist(
    (set) => ({
      requests: [],
      addRequest: (request) =>
        set(state => mayAppendLegacyRecord(state.requests,request.id)
          ? {requests:[newLegacyApprovalRecord(request,Date.now()), ...state.requests]}
          : state),
      // This is an explicit user-controlled removal of records whose
      // stored status was terminal. It never resolves an approval.
      clearResolved: () =>
        set(state => Array.isArray(state.requests)
          ? {requests:state.requests.filter(request => !isResolvedLegacyRecord(request))}
          : state),
    }),
    {
      name: 'manus-approval-store',
      storage: createJSONStorage(() => localStorage),
    }
  )
);
