import React, { useLayoutEffect, useState } from 'react';
import { Pause, Play, RotateCcw, Square, Trash2 } from 'lucide-react';
import { TaskQueueItem, taskRequiresAttachmentSelection, useTaskQueueStore } from '../../store/useTaskQueueStore';
import { taskQueuePage } from './taskQueuePage';
import { isFinishedQueueRecord } from '../../agent-core/queueDispatch';

interface TaskQueuePanelProps {
  currentSessionId?: string | null;
  onCancelRunningTask?: (task: TaskQueueItem) => void;
}

const STATUS_CLASS: Record<TaskQueueItem['status'], string> = {
  queued: 'text-text-tertiary border-border-subtle bg-bg-tertiary',
  running: 'text-accent-purple border-accent-purple/30 bg-accent-purple/10',
  paused: 'text-amber-300 border-amber-300/30 bg-amber-300/10',
  completed: 'text-accent-teal border-accent-teal/30 bg-accent-teal/10',
  failed: 'text-red-400 border-red-400/30 bg-red-400/10',
  cancelled: 'text-text-tertiary border-border-subtle bg-bg-secondary',
};

// Presentation only: the queue store owns retry/lease decisions. Both private
// selections must be made again in a new objective, not reused by these controls.
export function TaskQueueRetryControls({ task, resumeTask, requeueTask }: {
  task: TaskQueueItem;
  resumeTask: (id: string) => void;
  requeueTask: (id: string) => void;
}) {
  if (!['paused','failed','cancelled'].includes(task.status)) return null;
  // Match the store's note-before-attachment refusal precedence.
  if (task.requiresLocalNote) {
    return <span className="text-xs text-text-tertiary" title="Select a memory note again and submit a new objective. Previous note access is not reused.">Select note again</span>;
  }
  if (taskRequiresAttachmentSelection(task)) {
    return <span className="text-xs text-text-tertiary" title="Select the files again and submit a new objective">Attach again</span>;
  }
  if (task.status === 'paused') {
    return <button
      onClick={() => resumeTask(task.id)}
      className="rounded-lg p-1.5 text-text-tertiary hover:bg-bg-tertiary hover:text-accent-teal"
      title="Resume task"
      type="button"
    >
      <Play size={13} />
    </button>;
  }
  return <button
    onClick={() => requeueTask(task.id)}
    className="rounded-lg p-1.5 text-text-tertiary hover:bg-bg-tertiary hover:text-accent-purple"
    title="Mark ready to rerun"
    type="button"
  >
    <RotateCcw size={13} />
  </button>;
}

// The presentation cursor belongs to one mounted session owner. Switching
// sessions (or returning to the existing all-session view) starts at the
// newest page; it does not inherit an older page from another owner.
export const TaskQueuePanel: React.FC<TaskQueuePanelProps> = (props) => (
  <SessionTaskQueuePanel key={props.currentSessionId == null ? 'all-sessions' : 'session:'+props.currentSessionId} {...props}/>
);

const SessionTaskQueuePanel: React.FC<TaskQueuePanelProps> = ({ currentSessionId, onCancelRunningTask }) => {
  const {
    tasks,
    runnerEnabled,
    resumeTask,
    requeueTask,
    cancelTask,
    setRunnerEnabled,
    clearFinished,
  } = useTaskQueueStore();
  const sessionTasks = currentSessionId == null
    ? tasks
    : tasks.filter((task) => task.sessionId === currentSessionId);
  const [requestedPage, setRequestedPage] = useState(0);
  const { rows: visibleTasks, page, lastPage, total, start, end } = taskQueuePage(sessionTasks, requestedPage);
  // The visible page is immediately clamped by the pure helper. Retire the
  // obsolete cursor too so a removed page cannot reappear on later growth.
  useLayoutEffect(() => {
    if (requestedPage !== page) setRequestedPage(page);
  }, [requestedPage, page]);

  const handleCancel = (task: TaskQueueItem) => {
    if (task.status === 'running') {
      onCancelRunningTask?.(task);
    } else cancelTask(task.id);
  };

  return (
    <section className="border-b border-border-subtle bg-bg-secondary/20 px-6 py-3">
      <div className="mx-auto max-w-4xl rounded-lg border border-border-subtle bg-bg-primary/50 p-3">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-text-primary">Task Queue</h3>
            <p className="text-xs text-text-secondary">{currentSessionId == null ? 'All sessions' : 'This session'}</p>
            <p className="text-[11px] text-text-tertiary">
              Auto-run is {runnerEnabled ? 'on' : 'off'}; queued tasks run oldest-first when the agent is idle.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setRunnerEnabled(!runnerEnabled)}
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                runnerEnabled
                  ? 'border-accent-teal/30 bg-accent-teal/10 text-accent-teal'
                  : 'border-border-subtle text-text-tertiary hover:text-text-secondary'
              }`}
              type="button"
            >
              {runnerEnabled ? <Pause size={12} /> : <Play size={12} />}
              Auto-run {runnerEnabled ? 'On' : 'Off'}
            </button>
            <button
              onClick={() => clearFinished(currentSessionId == null
                ? { kind: 'all-sessions' } : { kind: 'session', sessionId: currentSessionId })}
              disabled={!sessionTasks.some(isFinishedQueueRecord)}
              className="flex items-center gap-1.5 rounded-lg border border-border-subtle px-2.5 py-1.5 text-[11px] font-medium text-text-tertiary hover:text-text-secondary disabled:opacity-50"
              type="button"
            >
              <Trash2 size={12} />
              {currentSessionId == null ? 'Clear Finished (all sessions)' : 'Clear Finished (this session)'}
            </button>
          </div>
        </div>

        {lastPage > 0 && (
          <nav aria-label="Task queue pages" className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-xs text-text-tertiary">Showing {start}–{end} of {total} tasks</p>
            <div className="flex gap-1">
              <button type="button" aria-label="Show newer tasks" disabled={page === 0}
                onClick={() => setRequestedPage(page - 1)}
                className="rounded-lg border border-border-subtle px-2 py-1 text-xs text-text-tertiary hover:text-text-secondary disabled:opacity-50">Newer</button>
              <button type="button" aria-label="Show older tasks" disabled={page === lastPage}
                onClick={() => setRequestedPage(page + 1)}
                className="rounded-lg border border-border-subtle px-2 py-1 text-xs text-text-tertiary hover:text-text-secondary disabled:opacity-50">Older</button>
            </div>
          </nav>
        )}

        {visibleTasks.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border-subtle bg-bg-secondary/40 p-3 text-xs text-text-tertiary">
            No queued tasks yet.
          </div>
        ) : (
          <div className="grid gap-2">
            {visibleTasks.map((task) => (
              <div key={task.id} data-task-queue-row className="flex items-center gap-3 rounded-lg bg-bg-secondary/50 p-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span data-task-queue-title className="truncate text-xs font-semibold text-text-secondary">{task.title}</span>
                    <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${STATUS_CLASS[task.status]}`}>
                      {task.status}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-[11px] text-text-tertiary">
                    Attempt {task.attempts} · Updated {new Date(task.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    {task.error ? ` · ${task.error}` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-1">
                  <TaskQueueRetryControls task={task} resumeTask={resumeTask} requeueTask={requeueTask} />
                  {(task.status === 'queued' || task.status === 'running' || task.status === 'paused') && (
                    <button
                      onClick={() => handleCancel(task)}
                      className="rounded-lg p-1.5 text-text-tertiary hover:bg-bg-tertiary hover:text-red-400"
                      title="Cancel task"
                      type="button"
                    >
                      <Square size={13} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
