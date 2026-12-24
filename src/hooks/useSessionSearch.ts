import { useMemo } from 'react';
import { useAgentStore } from '../store/useAgentStore';
import { buildSessionSearch, type SessionSearchFilters } from '../lib/sessionPresentation';

export type { GroupedSessions, SessionSearchFilters } from '../lib/sessionPresentation';

export function useSessionSearch(query: string, filters: SessionSearchFilters = {}) {
  const sessions=useAgentStore(state=>state.sessions);
  return useMemo(()=>buildSessionSearch(sessions,query,filters),
    [sessions,query,filters.favoriteOnly,filters.status,filters.tags,filters.sessionIds]);
}
