import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { attachmentUnavailable, revokeAttachmentFiles } from '../tools/attachments';
import { composerAttachmentCount } from '../agent-core/composerBrief';
import { clearFinishedQueueRecords, insertQueuedTask, type ClearFinishedQueueScope } from '../agent-core/queueDispatch';
import { memoryNoteUnavailable, revokeTaskMemoryNote } from '../tools/memoryNotes';
import { reviewedHistory,reviewedHistoryUnavailable } from '../agent-core/memory/reviewedHistory';
import {INTERRUPTED_TASK_ERROR,consumeQueueRetry,matchesQueueRetry,reviewedQueueRetryTasks,type QueueRetryReceipt} from '../agent-core/queueRetryReceipt';

export type TaskQueueStatus = 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';

export interface TaskQueueItem {
  id: string;
  sessionId: string;
  title: string;
  payload: string;
  status: TaskQueueStatus;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  completedAt?: number;
  error?: string;
  profileId?: string;
  attachmentCount?: number;
  requiresLocalNote?: boolean; // No note ID, title or text is stored in this queue.
  historyIsolated?: true; // Only omit earlier chat for this accepted task and its retries.
  reviewedHistoryRequired?: true; // Restriction, not a persisted receipt.
  attempts: number;
}

interface EnqueueTaskInput {
  id?: string;
  sessionId: string;
  title: string;
  payload: string;
  profileId?: string;
  attachmentCount?: number;
  requiresLocalNote?: boolean;
  historyIsolated?: true;
  reviewedHistoryRequired?: true;
}

interface TaskQueueState {
  tasks: TaskQueueItem[];
  runnerEnabled: boolean;
  enqueueTask: (task: EnqueueTaskInput) => string;
  startTask: (id: string) => void;
  pauseTask: (id: string) => void;
  resumeTask: (id: string) => void;
  requeueTask: (id: string) => void;
  retryFromUi: (receipt: QueueRetryReceipt, ownsAction: () => boolean) => boolean;
  cancelTask: (id: string) => void;
  completeTask: (id: string) => void;
  failTask: (id: string, error?: string) => void;
  setRunnerEnabled: (enabled: boolean) => void;
  clearFinished: (scope: ClearFinishedQueueScope) => void;
  clearSessionTasks: (sessionId: string) => void;
}

export function sessionHasPendingTasks(tasks: readonly TaskQueueItem[], sessionId: string) {
  return tasks.some(task => task.sessionId === sessionId &&
    (task.status === 'queued' || task.status === 'running' || task.status === 'paused'));
}

export function taskRequiresAttachmentSelection(task: TaskQueueItem): boolean {
  if(task.attachmentCount!==undefined)return true;
  try{return composerAttachmentCount(task.payload)!==0;}catch{return false;}
}
function attachmentExpired(task: TaskQueueItem): TaskQueueItem {
  return {...task,status:'failed',error:attachmentUnavailable,updatedAt:Date.now(),completedAt:Date.now()};
}
function noteExpired(task: TaskQueueItem): TaskQueueItem {
  return {...task,status:'failed',error:memoryNoteUnavailable,updatedAt:Date.now(),completedAt:Date.now()};
}
function reviewedExpired(task:TaskQueueItem):TaskQueueItem {return {...task,status:'failed',error:reviewedHistoryUnavailable,updatedAt:Date.now(),completedAt:Date.now()};}
function resumeOrRetry(tasks:TaskQueueItem[],id:string,updates:Partial<TaskQueueItem>):TaskQueueItem[] {
  const task=tasks.find(item=>item.id===id);
  if(task&&task.reviewedHistoryRequired!==undefined){reviewedHistory.revokeTask(task.sessionId,id);return tasks.map(row=>row.id===id?reviewedExpired(row):row);}
  // Pausing, cancelling or failing a task releases its File objects. Retrying
  // the original queue payload cannot reauthorize a lost selection.
  if(task?.requiresLocalNote) {
    revokeTaskMemoryNote(task.sessionId,id);
    return tasks.map(item=>item.id===id?noteExpired(item):item);
  }
  if(task&&taskRequiresAttachmentSelection(task)) {
    revokeAttachmentFiles(task.sessionId,id);
    return tasks.map(item=>item.id===id?attachmentExpired(item):item);
  }
  return updateTask(tasks,id,updates);
}
function updateTask(tasks: TaskQueueItem[], id: string, updates: Partial<TaskQueueItem>): TaskQueueItem[] {
  if (updates.status && ['completed', 'cancelled', 'failed', 'paused'].includes(updates.status)) {
    const task = tasks.find(item => item.id === id);
    if (task) revokeAttachmentFiles(task.sessionId, id);
  }
  if (updates.status && updates.status !== 'running') {
    const task = tasks.find(item => item.id === id);
    if(task){revokeTaskMemoryNote(task.sessionId,id);if(task.reviewedHistoryRequired!==undefined)reviewedHistory.revokeTask(task.sessionId,id);}
  }
  return tasks.map((task) =>
    task.id === id
      ? {
          ...task,
          ...updates,
          updatedAt: Date.now(),
        }
      : task
  );
}

export const useTaskQueueStore = create<TaskQueueState>()(
  persist(
    (set, get) => ({
      tasks: [],
      runnerEnabled: true,
      enqueueTask: (input) => {
        if((input.historyIsolated!==undefined&&input.historyIsolated!==true)||(input.reviewedHistoryRequired!==undefined&&(input.reviewedHistoryRequired!==true||input.historyIsolated!==true)))
          throw Error('Invalid task history choice. Submit the objective again.');
        const id = input.id || `task_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const task: TaskQueueItem = {
          id,
          sessionId: input.sessionId,
          title: input.title,
          payload: input.payload,
          profileId: input.profileId,
          attachmentCount: input.attachmentCount,
          requiresLocalNote: input.requiresLocalNote === true ? true : undefined,
          ...(input.historyIsolated===true?{historyIsolated:true as const}:{}),
          ...(input.reviewedHistoryRequired===true?{reviewedHistoryRequired:true as const}:{}),
          status: 'queued',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          attempts: 0,
        };
        // The cap applies to terminal history, never already accepted work.
        // Refuse before mutating the state or staging/revoking any capability.
        set((state) => ({ tasks: insertQueuedTask(state.tasks, task) }));
        return id;
      },
      startTask: (id) =>
        set((state) => ({
          tasks: updateTask(state.tasks, id, {
            status: 'running',
            startedAt: Date.now(),
            attempts: (state.tasks.find(task => task.id === id)?.attempts || 0) + 1,
            error: undefined,
          }),
        })),
      pauseTask: (id) =>
        set((state) => ({
          tasks: updateTask(state.tasks, id, { status: 'paused' }),
        })),
      resumeTask: (id) =>
        set((state) => ({
          tasks: resumeOrRetry(state.tasks, id, { status: 'queued', error: undefined }),
        })),
      requeueTask: (id) =>
        set((state) => ({
          tasks: resumeOrRetry(state.tasks, id, {
            status: 'queued',
            completedAt: undefined,
            error: undefined,
          }),
        })),
      // Separate compare-and-set for the visible ordinary retry control.
      // The older APIs above retain their internal expiry/FIFO semantics.
      retryFromUi: (receipt, ownsAction) => {
        let applied=false;
        try{
          const before=get();
          if(!matchesQueueRetry(before,receipt)||ownsAction()!==true||get()!==before||
            !matchesQueueRetry(before,receipt))return false;
          const tasks=reviewedQueueRetryTasks(before,receipt,Date.now());
          if(!tasks||get()!==before||ownsAction()!==true||get()!==before||
            !matchesQueueRetry(before,receipt)||get()!==before)return false;
          // No UI callback or potentially reentrant source read inside the
          // updater. All source checks precede this same-stack identity CAS.
          // Keep the existing ordinary retry's defensive note revocation.
          set(state=>{
            if(state!==before||!consumeQueueRetry(receipt))return state;
            revokeTaskMemoryNote(receipt.sessionId,receipt.taskId);
            applied=true;
            return {tasks};
          });
        }catch{/* Existing persistence may fail after the in-memory update. */}
        return applied;
      },
      cancelTask: (id) =>
        set((state) => ({
          tasks: updateTask(state.tasks, id, {
            status: 'cancelled',
            completedAt: Date.now(),
          }),
        })),
      completeTask: (id) =>
        set((state) => ({
          tasks: updateTask(state.tasks, id, {
            status: 'completed',
            completedAt: Date.now(),
          }),
        })),
      failTask: (id, error) =>
        set((state) => ({
          tasks: updateTask(state.tasks, id, {
            status: 'failed',
            completedAt: Date.now(),
            error,
          }),
        })),
      setRunnerEnabled: (enabled) => set({ runnerEnabled: enabled }),
      clearFinished: scope =>
        set((state) => ({
          tasks: clearFinishedQueueRecords(state.tasks, scope),
        })),
      clearSessionTasks: sessionId => set(state => ({
        tasks: sessionHasPendingTasks(state.tasks, sessionId)
          ? state.tasks : state.tasks.filter(task => task.sessionId !== sessionId),
      })),
    }),
    {
      name: 'manus-task-queue-store',
      storage: createJSONStorage(() => localStorage),
      // A reloaded app cannot own or resume the previous process’s run.
      merge: (saved, current) => {
        const previous = saved as Partial<TaskQueueState> | undefined;
        const tasks = Array.isArray(previous?.tasks) ? previous.tasks : current.tasks;
        return {
          ...current,
          runnerEnabled: typeof previous?.runnerEnabled === 'boolean' ? previous.runnerEnabled : current.runnerEnabled,
          tasks: tasks.map(task =>
            ['running','queued','paused'].includes(task.status)&&task.reviewedHistoryRequired!==undefined?reviewedExpired(task):
            ['running','queued','paused'].includes(task.status) && task.requiresLocalNote === true
              ? noteExpired(task)
              : ['running','queued','paused'].includes(task.status) && taskRequiresAttachmentSelection(task)
                ? attachmentExpired(task)
                : task.status === 'running'
                ? { ...task, status: 'failed', error: INTERRUPTED_TASK_ERROR,
                    updatedAt: Date.now(), completedAt: Date.now() }
                : task),
        };
      },
    }
  )
);
