import type { TaskQueueItem } from '../store/useTaskQueueStore';

export const MAX_QUEUE_RECORDS = 100;
export const queueCapacityMessage = 'The task queue is full. Finish or cancel an unfinished task before sending. Your draft is unchanged.';

export class QueueSubmissionRefusal extends Error {
  readonly reason: 'capacity' | 'duplicate';
  constructor(reason: 'capacity' | 'duplicate') {
    super(reason === 'capacity' ? queueCapacityMessage : 'This task identity already exists. Your draft is unchanged; try sending again.');
    this.reason = reason;
  }
}

export function isFinishedQueueRecord(task: TaskQueueItem): boolean {
  return task?.status === 'completed' || task?.status === 'failed' || task?.status === 'cancelled';
}

export type ClearFinishedQueueScope = { kind: 'session'; sessionId: string } | { kind: 'all-sessions' };

/** Clearing visible history never removes another session's records unless the
 * caller explicitly chose the all-session scope. Unknown persisted statuses
 * are not evidence that work is finished; preserve them as under capacity pruning. */
export function clearFinishedQueueRecords(tasks: readonly TaskQueueItem[], scope: ClearFinishedQueueScope): TaskQueueItem[] {
  return tasks.filter(task => !isFinishedQueueRecord(task) ||
    !(scope.kind === 'all-sessions' || (scope.kind === 'session' && task.sessionId === scope.sessionId)));
}

/** Unknown persisted states are protected too: only known terminal history
 * may be evicted under the existing total-record limit. */
export function queueHasSubmissionRoom(tasks: readonly TaskQueueItem[]): boolean {
  let protectedCount = 0;
  for (const task of tasks) {
    if (!isFinishedQueueRecord(task) && ++protectedCount >= MAX_QUEUE_RECORDS) return false;
  }
  return true;
}

/** Insert one new task at the front without dropping accepted work or
 * changing the relative insertion order of any retained records. Throw
 * before mutating/persisting the store, not after a task has been accepted. */
export function insertQueuedTask(tasks: readonly TaskQueueItem[], task: TaskQueueItem): TaskQueueItem[] {
  if (tasks.some(existing => existing?.id === task.id)) throw new QueueSubmissionRefusal('duplicate');
  if (!queueHasSubmissionRoom(tasks)) throw new QueueSubmissionRefusal('capacity');
  const kept = tasks.slice();
  for (let index = kept.length - 1; index >= 0 && kept.length >= MAX_QUEUE_RECORDS; index--) {
    if (isFinishedQueueRecord(kept[index])) kept.splice(index, 1);
  }
  return [task, ...kept];
}

export type QueueTaskIdentity = Pick<TaskQueueItem,'id'|'sessionId'|'payload'|'historyIsolated'|'reviewedHistoryRequired'>;

export function validQueueHistoryChoice(value:unknown,reviewed?:unknown):value is true|undefined {
  return (value===true||value===undefined)&&(reviewed===undefined||(reviewed===true&&value===true));
}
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
  return task&&sameQueueIdentity(task,requested)?task:undefined;
}

function sameQueueIdentity(task:TaskQueueItem,requested:QueueTaskIdentity):boolean {
  return task.id===requested.id&&task.sessionId===requested.sessionId&&task.payload===requested.payload&&
    task.historyIsolated===requested.historyIsolated&&task.reviewedHistoryRequired===requested.reviewedHistoryRequired;
}

/** Match the unique accepted running record, including its inbound-history
 * choice. A malformed or ambiguous persisted choice must never become an
 * ordinary request that replays older chat. */
export function matchingRunningTask(tasks:readonly TaskQueueItem[],requested:QueueTaskIdentity):TaskQueueItem|undefined {
  const matches=tasks.filter(task=>task.id===requested.id);
  const task=matches.length===1?matches[0]:undefined;
  return task&&task.status==='running'&&validQueueHistoryChoice(task.historyIsolated,task.reviewedHistoryRequired)&&sameQueueIdentity(task,requested)?task:undefined;
}
