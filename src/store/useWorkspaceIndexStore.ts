import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export type WorkspaceIndexSource = 'session' | 'file' | 'memory';

export interface WorkspaceIndexDocument {
  id: string;
  source: WorkspaceIndexSource;
  title: string;
  content: string;
  path?: string;
  sessionId?: string;
  updatedAt: number;
}

export interface WorkspaceSearchResult {
  document: WorkspaceIndexDocument;
  score: number;
  highlights: string[];
}

interface WorkspaceIndexState {
  documents: WorkspaceIndexDocument[];
  upsertDocument: (document: Omit<WorkspaceIndexDocument, 'updatedAt'>) => void;
  removeDocument: (id: string) => void;
  clearIndex: () => void;
  search: (query: string, limit?: number) => WorkspaceSearchResult[];
}

function tokenize(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9_./-]+/).filter(Boolean);
}

function scoreDocument(query: string, document: WorkspaceIndexDocument): WorkspaceSearchResult | null {
  const terms = tokenize(query);
  if (terms.length === 0) return null;
  const haystack = `${document.title}\n${document.path || ''}\n${document.content}`.toLowerCase();
  let score = 0;
  const highlights: string[] = [];

  for (const term of terms) {
    const count = haystack.split(term).length - 1;
    if (count > 0) {
      score += count * (document.title.toLowerCase().includes(term) ? 3 : 1);
      const index = haystack.indexOf(term);
      highlights.push(document.content.slice(Math.max(0, index - 60), index + term.length + 120).replace(/\s+/g, ' ').trim());
    }
  }

  return score > 0 ? { document, score, highlights: highlights.slice(0, 3) } : null;
}

export const useWorkspaceIndexStore = create<WorkspaceIndexState>()(
  persist(
    (set, get) => ({
      documents: [],
      upsertDocument: (document) =>
        set((state) => ({
          documents: [
            { ...document, updatedAt: Date.now() },
            ...state.documents.filter((item) => item.id !== document.id),
          ].slice(0, 1000),
        })),
      removeDocument: (id) =>
        set((state) => ({
          documents: state.documents.filter((document) => document.id !== id),
        })),
      clearIndex: () => set({ documents: [] }),
      search: (query, limit = 10) =>
        get()
          .documents.map((document) => scoreDocument(query, document))
          .filter((item): item is WorkspaceSearchResult => !!item)
          .sort((a, b) => b.score - a.score)
          .slice(0, limit),
    }),
    {
      name: 'manus-workspace-index',
      storage: createJSONStorage(() => localStorage),
    }
  )
);
