
import { useMemo } from 'react';
import { useAgentStore, AgentSession } from '../store/useAgentStore';

export interface GroupedSessions {
  label: string;
  sessions: AgentSession[];
}

function getDateGroup(timestamp: number): string {
  const now = new Date();
  const date = new Date(timestamp);
  const diffMs = now.getTime() - date.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  const isToday = date.toDateString() === now.toDateString();
  if (isToday) return 'Today';

  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';

  if (diffDays <= 7) return 'Last 7 Days';

  return 'Older';
}

const GROUP_ORDER = ['Today', 'Yesterday', 'Last 7 Days', 'Older'];

export function useSessionSearch(query: string) {
  const { sessions } = useAgentStore();

  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim();
    if (!q) return sessions;
    return sessions.filter(s => {
      const matchTitle = s.title.toLowerCase().includes(q);
      const matchTags = s.tags?.some(tag => tag.toLowerCase().includes(q)) || false;
      return matchTitle || matchTags;
    });
  }, [sessions, query]);

  const grouped = useMemo((): GroupedSessions[] => {
    const groups = new Map<string, AgentSession[]>();

    for (const session of filtered) {
      const label = getDateGroup(session.timestamp);
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label)!.push(session);
    }

    // Sort sessions within each group by timestamp descending
    for (const [, groupSessions] of groups) {
      groupSessions.sort((a, b) => b.timestamp - a.timestamp);
    }

    // Return in defined order
    return GROUP_ORDER
      .filter(label => groups.has(label))
      .map(label => ({ label, sessions: groups.get(label)! }));
  }, [filtered]);

  const totalCount = sessions.length;
  const filteredCount = filtered.length;

  return { grouped, totalCount, filteredCount };
}

