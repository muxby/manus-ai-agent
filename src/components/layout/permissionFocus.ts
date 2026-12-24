// A neutral heading starts outside the tab order. From there, Tab enters at
// the first visible control and Shift+Tab enters at the last; both directions
// cycle without letting browser/window chrome or another panel take the key.
export function nextPermissionFocus(current: number, count: number, backward: boolean): number {
  if (!Number.isSafeInteger(count) || count < 1) return -1;
  if (!Number.isSafeInteger(current) || current < 0 || current >= count) return backward ? count - 1 : 0;
  if (backward) return current === 0 ? count - 1 : current - 1;
  return current === count - 1 ? 0 : current + 1;
}
