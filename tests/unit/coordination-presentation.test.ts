import { describe, expect, it } from 'vitest';
import { coordinationDisplayLabel, coordinationPresentation } from '../../src/components/AgentCoordination/coordinationPresentation';
import type { AgentEvent } from '../../src/agent-core/types';
import type { ScopedAgentEvent } from '../../src/agent-core/runScope';

const scope = { sessionId: 'fixture-session', runId: 'fixture-run' };
const events = (...items: AgentEvent[]): ScopedAgentEvent[] => items.map(event => ({ ...event, ...scope }));
const thinking = { type: 'status_change', status: 'thinking' } as const;
const spawn = (agentId: string): AgentEvent => ({ type: 'orchestrator_event', eventType: 'sub_agent_spawned', agentId });
const complete = (agentId: string): AgentEvent => ({ type: 'orchestrator_event', eventType: 'sub_agent_completed', agentId });
const fail = (agentId: string): AgentEvent => ({ type: 'orchestrator_event', eventType: 'sub_agent_failed', agentId });
const final = { type: 'final_answer', content: 'Fixture result' } as const;
const abort = { type: 'error', message: 'Agent was aborted by user.' } as const;

describe('current-run coordination presentation', () => {
  it('labels the observed primary and existing text-only review roles without changing IDs or inventing workers', () => {
    const idle = coordinationPresentation([]);
    expect(idle).toMatchObject({id:'orchestrator',name:'@orchestrator',task:'No run observed',status:'idle',children:[]});
    expect(coordinationDisplayLabel(idle)).toBe('Primary');
    const observed = events(thinking,spawn('reviewer'),complete('reviewer'),spawn('alternative'),
      fail('alternative'),spawn('utility-input-reviewer'),complete('utility-input-reviewer'),
      spawn('unknown-real-label'),final);
    const before=JSON.stringify(observed);
    const run=coordinationPresentation(observed);
    expect([run,...run.children].map(node=>[
      node.name,coordinationDisplayLabel(node),node.status,
    ])).toEqual([
      ['@orchestrator','Primary','completed'],
      ['reviewer','Text review','completed'],
      ['alternative','Text alternative','failed'],
      ['utility-input-reviewer','Input suggestion','completed'],
      ['unknown-real-label','unknown-real-label','not completed'],
    ]);
    expect(run.children.map(child=>child.id)).toEqual([
      'helper:fixture-run:1','helper:fixture-run:3','helper:fixture-run:5','helper:fixture-run:7',
    ]);
    expect(JSON.stringify(observed)).toBe(before);
  });
  it('shows idle without events and marks an actual solo final, not a status message', () => {
    expect(coordinationPresentation([])).toMatchObject({ status: 'idle', children: [] });
    expect(coordinationPresentation(events(thinking, {type:'status_change',status:'completed'}))).toMatchObject({ status: 'thinking', children: [] });
    expect(coordinationPresentation(events(thinking, final))).toMatchObject({ status: 'completed', children: [] });
    expect(coordinationPresentation(events(final))).toMatchObject({ status: 'completed', children: [] });
  });

  it('retains completed and failed reviewer receipts while ending only unfinished helpers as cancelled', () => {
    const prefix = [thinking, spawn('reviewer'), complete('reviewer'), spawn('failed-helper'), fail('failed-helper'), spawn('alternative')];
    const before = coordinationPresentation(events(...prefix));
    expect(before.children.map(child => child.status)).toEqual(['completed','failed','thinking']);
    const after = coordinationPresentation(events(...prefix, abort, complete('alternative'), spawn('late'), thinking, final));
    expect(after.status).toBe('cancelled');
    expect(after.children.map(child => [child.name,child.status])).toEqual([
      ['reviewer','completed'],['failed-helper','failed'],['alternative','cancelled'],
    ]);
    expect(after.children.map(child => child.id)).toEqual(before.children.map(child => child.id));
    expect(before.children[2].status).toBe('thinking');
  });

  it('keeps the first explicit terminal per helper spawn when later receipts contradict it', () => {
    const prefix = [thinking, spawn('reviewer'), complete('reviewer'), fail('reviewer'),
      spawn('alternative'), fail('alternative'), complete('alternative')];
    const before = coordinationPresentation(events(...prefix));
    expect(before.children.map(child => child.status)).toEqual(['completed','failed']);
    const after = coordinationPresentation(events(...prefix,spawn('reviewer'),fail('reviewer'),complete('reviewer'),final));
    expect(after.status).toBe('completed');
    expect(after.children.map(child => child.status)).toEqual(['completed','failed','failed']);
    expect(after.children.slice(0,2).map(child => child.id)).toEqual(before.children.map(child => child.id));
    expect(after.children[2].id).not.toBe(after.children[0].id);
  });

  it('does not describe a generic error or unconfirmed stop as a confirmed cancellation', () => {
    const prefix = [thinking, spawn('reviewer'), complete('reviewer'), spawn('alternative')];
    const waiting = coordinationPresentation(events(...prefix,
      {type:'status_change',status:'acting',message:'Could not confirm cancellation. Try Stop again.'},
      {type:'tool_result',toolName:'Utility.wordCount',output:'Unavailable',success:false,durationMs:1}));
    expect(waiting.status).toBe('acting');
    expect(waiting.children[1].status).toBe('thinking');
    for(const message of [
      'Provider failed.',
      'This run is no longer active, but its terminal result was not received. Its outcome is unknown; review any prior actions before retrying.',
      'Agent was aborted by user. Extra unconfirmed detail.',
    ]) {
      const ended = coordinationPresentation(events(...prefix,{type:'error',message}));
      expect(ended.status).toBe('failed');
      expect(ended.children.map(child => child.status)).toEqual(['completed','not completed']);
    }
  });

  it('keeps synthesis pending until the actual terminal and does not invent a completed reviewer', () => {
    const prefix = [thinking, spawn('reviewer'), complete('reviewer'), spawn('alternative'),
      {type:'orchestrator_event',eventType:'synthesis_started'} as const,
      {type:'orchestrator_event',eventType:'synthesis_complete'} as const];
    expect(coordinationPresentation(events(...prefix)).status).toBe('acting');
    expect(coordinationPresentation(events(...prefix,abort)).status).toBe('cancelled');
    const success = coordinationPresentation(events(...prefix,final));
    expect(success.status).toBe('completed');
    expect(success.children.map(child => child.status)).toEqual(['completed','not completed']);
  });

  it('uses stable per-spawn keys, not the clock, and does not invent fallback helper nodes', () => {
    const prefix = events(thinking, spawn('repeat'), complete('repeat'), spawn('repeat'));
    const before = coordinationPresentation(prefix);
    const after = coordinationPresentation([...prefix,...events(
      {type:'orchestrator_event',eventType:'task_delegated',agentId:'model-fallback'},
      fail('model-fallback'), complete('repeat'), final,
    )]);
    const again = coordinationPresentation(prefix);
    expect(again).toEqual(before);
    expect(new Set(before.children.map(child => child.id)).size).toBe(2);
    expect(after.children.map(child => child.id)).toEqual(before.children.map(child => child.id));
    expect(after.children.map(child => child.status)).toEqual(['completed','completed']);
    expect(coordinationPresentation(prefix.map(event=>({...event,runId:'next-run'}))).children[0].id).not.toBe(before.children[0].id);
  });
});
