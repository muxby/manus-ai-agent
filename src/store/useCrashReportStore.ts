import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export interface CrashReport {
  id: string;
  error: string;
  stack?: string;
  componentStack?: string;
  description?: string;
  includeSessionData: boolean;
  submitted: boolean;
  createdAt: number;
}

interface CrashReportState {
  reports: CrashReport[];
  addReport: (report: Omit<CrashReport, 'id' | 'createdAt' | 'submitted'> & { submitted?: boolean }) => string;
  markSubmitted: (id: string) => void;
  clearReports: () => void;
}

export const useCrashReportStore = create<CrashReportState>()(
  persist(
    (set) => ({
      reports: [],
      addReport: (report) => {
        const id = `crash_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        set((state) => ({
          reports: [
            {
              ...report,
              id,
              submitted: report.submitted || false,
              createdAt: Date.now(),
            },
            ...state.reports,
          ].slice(0, 25),
        }));
        return id;
      },
      markSubmitted: (id) =>
        set((state) => ({
          reports: state.reports.map((report) =>
            report.id === id ? { ...report, submitted: true } : report
          ),
        })),
      clearReports: () => set({ reports: [] }),
    }),
    {
      name: 'manus-crash-reports',
      storage: createJSONStorage(() => localStorage),
    }
  )
);
