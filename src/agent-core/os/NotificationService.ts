// In-app only. Do not ask for operating-system notification access or send
// task descriptions/errors/approval contexts to OS notification surfaces.
export type NotificationType = 'info' | 'success' | 'warning' | 'error';
export type LifecycleNotice = 'task-completed' | 'task-failed' | 'task-stopped' | 'legacy-breakpoint-recorded';
export const MAX_IN_APP_NOTICES = 50;
export interface InAppNotification {
  readonly id: string;
  readonly type: NotificationType;
  readonly title: string;
  readonly message: string;
  readonly timestamp: number;
  readonly read: boolean;
}

const noticeCopy: Readonly<Record<LifecycleNotice, Pick<InAppNotification,'type'|'title'|'message'>>> = Object.freeze({
  'task-completed': {type:'success',title:'Task completed',message:'A task finished. Review its session for the result.'},
  'task-failed': {type:'error',title:'Task did not finish',message:'Review your session for the error or blocked step.'},
  'task-stopped': {type:'info',title:'Task stopped',message:'A task was cancelled. Review the session for its status.'},
  'legacy-breakpoint-recorded': {type:'warning',title:'Legacy breakpoint recorded',message:'The Approval Center shows history only. Live requests use the Permission Required dialog.'},
});

const emptyNotices: readonly InAppNotification[] = Object.freeze([]);

/** Bounded, volatile, generic status notices from the actual task lifecycle. */
export class InAppNotificationStore {
  private notices: readonly InAppNotification[] = emptyNotices;
  private listeners = new Set<() => void>();
  private nextId = 1;

  getSnapshot = () => this.notices;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private replace(notices: readonly InAppNotification[]) {
    this.notices = Object.freeze(notices);
    // An unavailable UI or broken subscriber must not interrupt task
    // completion or prevent other listeners from receiving a status.
    for (const listener of this.listeners) {
      try { listener(); } catch { /* status presentation is nonessential */ }
    }
  }

  publish(kind: LifecycleNotice): string | undefined {
    if (!Object.hasOwn(noticeCopy,kind)) return;
    // No task title, session ID, model/tool output, error or user-provided
    // message is accepted. The producer publishes only a known lifecycle kind.
    const row:InAppNotification=Object.freeze({
      ...noticeCopy[kind], id:'notice_'+this.nextId++, timestamp:Date.now(), read:false,
    });
    this.replace([row,...this.notices].slice(0,MAX_IN_APP_NOTICES));
    return row.id;
  }

  dismiss = (id: string) => {
    if (this.notices.some(row => row.id===id)) this.replace(this.notices.filter(row=>row.id!==id));
  };
  dismissAll = () => {
    if (this.notices.length) this.replace(emptyNotices);
  };
  markRead = (id: string) => {
    if (this.notices.some(row=>row.id===id&&!row.read))
      this.replace(this.notices.map(row=>row.id===id?Object.freeze({...row,read:true}):row));
  };
  markAllRead = () => {
    if (this.notices.some(row=>!row.read))
      this.replace(this.notices.map(row=>row.read?row:Object.freeze({...row,read:true})));
  };
}

export const NotificationService = new InAppNotificationStore();
