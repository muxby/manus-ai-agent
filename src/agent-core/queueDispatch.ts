import type { TaskQueueItem } from '../store/useTaskQueueStore';

export type QueueTaskIdentity = Pick<TaskQueueItem,'id'|'sessionId'|'payload'>;
export type QueueDispatchState = Readonly<{
  runnerEnabled:boolean; runnerReady:boolean; streamReady:boolean;
  isRunning:boolean; hasActiveTask:boolean;
}>;

/** Readiness is an execution handoff, not a permission or model setting.
 * Restored queued work remains queued until both lifecycle listeners are live. */
export function nextReadyQueuedTask(tasks:readonly TaskQueueItem[], state:QueueDispatchState):TaskQueueItem|undefined {
  if (!state.runnerEnabled || !state.runnerReady || !state.streamReady || state.isRunning || state.hasActiveTask) return;
  return oldestQueuedTask(tasks);
}

function oldestQueuedTask(tasks:readonly TaskQueueItem[]):TaskQueueItem|undefined {
  // The queue store prepends accepted records and persists that order;
  // updates, filtering and hydration preserve it. Wall-clock timestamps
  // may tie or move backward, so only insertion order defines FIFO.
  for(let index=tasks.length-1;index>=0;index--){
    const task=tasks[index];
    if(task.status==='queued')return task;
  }
  return undefined;
}

/** React effects may hold an older task list. Do not resurrect a cancelled,
 * paused, replaced or already running queue record from an old render, or
 * bypass earlier queued work on an immediate composer Send. */
export function matchingQueuedTask(tasks:readonly TaskQueueItem[], requested:QueueTaskIdentity):TaskQueueItem|undefined {
  const task=oldestQueuedTask(tasks);
  return task&&task.id===requested.id&&task.sessionId===requested.sessionId&&task.payload===requested.payload?task:undefined;
}
