import type { AgentSession } from '../store/useAgentStore';
import type { CostRecord } from '../store/useCostStore';
import type { TranscriptEvent } from '../store/useTranscriptStore';
import type { TaskQueueItem } from '../store/useTaskQueueStore';

export function localWeek(sessions: AgentSession[], now = Date.now()) {
  return Array.from({ length: 7 }, (_, index) => {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - 6 + index);
    const end = new Date(start); end.setDate(end.getDate() + 1);
    const rows = sessions.filter(s => s.timestamp >= start.getTime() && s.timestamp < end.getTime() && s.timestamp <= now);
    return { name: start.toLocaleDateString(undefined, { weekday: 'short' }), sessions: rows.length, completed: rows.filter(s => s.status === 'completed').length };
  });
}

function counts(labels: string[]) {
  const buckets = new Map<string, number>();
  for (const label of labels) buckets.set(label, (buckets.get(label) ?? 0) + 1);
  return [...buckets].map(([name, value]) => ({ name, value })).sort((a,b) => b.value - a.value || a.name.localeCompare(b.name));
}
export function recordedModels(sessions: AgentSession[], records: CostRecord[]) {
  const ids = new Set(sessions.map(s => s.id));
  return counts(records.filter(r => ids.has(r.sessionId)).map(r => r.model?.trim() || 'Unknown model'));
}
export function recordedTools(sessions: AgentSession[], events: Record<string, TranscriptEvent[]>) {
  return counts(sessions.flatMap(s => (Object.hasOwn(events, s.id) ? events[s.id] : [])
    .filter(e => e.type === 'tool_call' && e.sessionId === s.id)
    .map(e => e.label?.replace(/^Tool:\s*/, '').trim() || 'Unknown tool')));
}
export function taskDurations(tasks: TaskQueueItem[], sessions: AgentSession[]) {
  const ids = new Set(sessions.map(s => s.id));
  return tasks.filter(t => ids.has(t.sessionId) && t.status === 'completed' && Number.isFinite(t.startedAt) && Number.isFinite(t.completedAt) && t.startedAt! >= 0 && t.completedAt! >= t.startedAt!)
    .map(t => t.completedAt! - t.startedAt!);
}
export function formatElapsed(ms: number) {
  if (ms < 1000) return Math.round(ms) + ' ms';
  if (ms < 60000) return Number((ms / 1000).toFixed(1)) + ' s';
  return Math.floor(ms / 60000) + 'm ' + Math.floor((ms % 60000) / 1000) + 's';
}
