// Pure presentation over the existing newest-first queue. Never rearrange,
// remove, execute, or persist tasks while browsing its older rows.
export const TASK_QUEUE_PAGE_SIZE = 5;

export function taskQueuePage<T>(tasks: readonly T[], requestedPage: number) {
  const total = tasks.length;
  const lastPage = Math.max(0, Math.ceil(total / TASK_QUEUE_PAGE_SIZE) - 1);
  const page = Number.isSafeInteger(requestedPage)
    ? Math.min(lastPage, Math.max(0, requestedPage)) : 0;
  const offset = page * TASK_QUEUE_PAGE_SIZE;
  const end = Math.min(total, offset + TASK_QUEUE_PAGE_SIZE);
  return {
    page, lastPage, total, start: total ? offset + 1 : 0, end,
    rows: tasks.slice(offset, end),
  };
}
