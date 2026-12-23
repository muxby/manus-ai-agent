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
  saveMemoryNote: (title: string, content: string, id?: string) => string;
  removeMemoryNote: (id: string) => void;
  search: (query: string, limit?: number) => WorkspaceSearchResult[];
}

export const MAX_MEMORY_NOTES = 64;
export const MAX_MEMORY_NOTE_BYTES = 4096;
export const MAX_MEMORY_TITLE_BYTES = 120;
const control = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
export function memoryTextBytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}
function cleanMemoryNote(title: string, content: string) {
  if (!content.trim() || control.test(content) || memoryTextBytes(content) > MAX_MEMORY_NOTE_BYTES) {
    throw Error('Enter nonempty plain text up to 4 KiB (4,096 UTF-8 bytes).');
  }
  // A blank title stays generic, so private body text is never used as a label.
  const label = title.trim() || 'Untitled note';
  if (/[\r\n\t]/.test(label) || control.test(label) || memoryTextBytes(label) > MAX_MEMORY_TITLE_BYTES) {
    throw Error('Use a single-line title up to 120 UTF-8 bytes.');
  }
  return {title: label, content};
}

// Existing manual notes are never silently displaced by ordinary search indexing.
function boundedIndex(documents: WorkspaceIndexDocument[]): WorkspaceIndexDocument[] {
  let indexRecords = 0;
  return documents.filter(document => document.source === 'memory' || indexRecords++ < 1000);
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
      upsertDocument: (document) => {
        if (document.source === 'memory' || get().documents.some(item => item.id === document.id && item.source === 'memory')) {
          throw Error('Use the manual memory note controls to manage notes.');
        }
        set((state) => ({
          documents: boundedIndex([
            { ...document, updatedAt: Date.now() },
            ...state.documents.filter((item) => item.id !== document.id),
          ]),
        }));
      },
      removeDocument: (id) =>
        set((state) => ({
          documents: state.documents.filter((document) => document.source === 'memory' || document.id !== id),
        })),
      clearIndex: () => set(state => ({ documents: state.documents.filter(document => document.source === 'memory') })),
      saveMemoryNote: (title, content, id) => {
        const note = cleanMemoryNote(title, content);
        const current = get().documents;
        const existing = id ? current.find(document => document.id === id && document.source === 'memory') : undefined;
        if (id && !existing) throw Error('This memory note no longer exists. Refresh your selection.');
        if (!existing && current.filter(document => document.source === 'memory').length >= MAX_MEMORY_NOTES) {
          throw Error('The 64-note limit is reached. Remove a note before creating another.');
        }
        const noteId = existing?.id ?? 'memory:' + crypto.randomUUID();
        set(state => ({ documents: [
          { ...existing, ...note, id: noteId, source: 'memory', updatedAt: Date.now() },
          ...state.documents.filter(document => document.id !== noteId),
        ] }));
        return noteId;
      },
      removeMemoryNote: id => set(state => ({
        documents: state.documents.filter(document => document.source !== 'memory' || document.id !== id),
      })),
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
