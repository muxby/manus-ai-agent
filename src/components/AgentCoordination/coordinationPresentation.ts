import type { ScopedAgentEvent } from '../../agent-core/runScope';

type LiveStatus = 'idle' | 'thinking' | 'acting' | 'waiting';
type CoordinationStatus = LiveStatus | 'completed' | 'failed' | 'cancelled' | 'not completed';

export interface AgentNode {
  id: string;
  name: string;
  task?: string;
  status: CoordinationStatus;
  children: AgentNode[];
}

// The normal runner emits these exact current-run review IDs from
// reviewDraft / utilityInputReview. Their calls are text-only and sequential,
// not independent tool-running workers or separate provider assignments.
// Keep the observed identity unchanged; unknown event IDs remain their own
// labels. A future genuinely delegated route needs typed role provenance.
export function coordinationDisplayLabel(node: Pick<AgentNode,'id'|'name'>): string {
  if (node.id === 'orchestrator' && node.name === '@orchestrator') return 'Primary';
  switch (node.name) {
    case 'reviewer': return 'Text review';
    case 'alternative': return 'Text alternative';
    case 'utility-input-reviewer': return 'Input suggestion';
    default: return node.name;
  }
}

function isLiveStatus(status: string): status is LiveStatus {
  return status === 'idle' || status === 'thinking' || status === 'acting' || status === 'waiting';
}

// This is a presentation of the single current run observed by the existing
// session-scoped stream. It does not start, stop, infer, or persist a run.
export function coordinationPresentation(events: readonly ScopedAgentEvent[]): AgentNode {
  const root: AgentNode = {
    id: 'orchestrator', name: '@orchestrator', status: 'idle', task: events.length ? 'Main Objective' : 'No run observed', children: [],
  };
  const helpers = new Map<string, AgentNode>();

  for (const [index, event] of events.entries()) {
    if (event.type === 'final_answer' || event.type === 'error') {
      // Use the same confirmed abort receipt as the task queue. Neither a
      // cancellation request nor a failed tool is a terminal receipt.
      const cancelled = event.type === 'error' && event.message === 'Agent was aborted by user.';
      root.status = event.type === 'final_answer' ? 'completed' : cancelled ? 'cancelled' : 'failed';
      for (const child of root.children) {
        if (isLiveStatus(child.status)) child.status = cancelled ? 'cancelled' : 'not completed';
      }
      // No later event in the same observed run can reopen a terminal graph.
      break;
    }
    if (event.type === 'orchestrator_event') {
      if (event.eventType === 'sub_agent_spawned' && event.agentId) {
        const agent: AgentNode = {
          // The same observed spawn keeps its key when more events arrive.
          id: `helper:${event.runId}:${index}`, name: event.agentId,
          status: 'thinking', task: event.task, children: [],
        };
        helpers.set(event.agentId, agent);
        root.children.push(agent);
      } else if (event.agentId &&
        (event.eventType === 'sub_agent_completed' || event.eventType === 'sub_agent_failed')) {
        const agent = helpers.get(event.agentId);
        // Once an explicit terminal was observed for this spawn, a delayed
        // or contradictory receipt cannot rewrite its known outcome.
        if (agent && isLiveStatus(agent.status)) {
          agent.status = event.eventType === 'sub_agent_completed' ? 'completed' : 'failed';
        }
      } else if (event.eventType === 'synthesis_started' || event.eventType === 'synthesis_complete') {
        // Synthesis completion is an intermediate event, not the final
        // answer's delivery. It can still be followed by a Stop or error.
        root.status = 'acting';
      }
    } else if (event.type === 'status_change' && isLiveStatus(event.status)) {
      // Preserve the legacy named live status presentation without treating
      // it as a helper terminal receipt.
      const name = 'name' in event && typeof event.name === 'string' ? event.name : undefined;
      if (name) {
        const agent = helpers.get(name);
        if (agent && isLiveStatus(agent.status)) agent.status = event.status;
      } else {
        root.status = event.status;
      }
    }
  }
  return root;
}
