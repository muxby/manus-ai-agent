// These helpers inspect the actual rendered feed, not a document-wide
// selector, a guessed index, or a message preview elsewhere on screen.
export function exactFeedRow(feed: HTMLDivElement, index: number, id: string): HTMLDivElement | undefined {
  const body = feed.children.length === 1 ? feed.firstElementChild : null;
  if (!(body instanceof HTMLDivElement)) return;
  const rows = Array.from(body.children).filter(element =>
    element instanceof HTMLDivElement && (element.dataset.index === String(index) ||
      element.dataset.messageId === id));
  const row = rows.length === 1 ? rows[0] : undefined;
  return row instanceof HTMLDivElement && row.isConnected && row.dataset.index === String(index) &&
    row.dataset.messageId === id ? row : undefined;
}
export function visibleFeedTarget(feed: HTMLDivElement, target: HTMLElement): boolean {
  if (!feed.isConnected || !target.isConnected || !feed.contains(target) ||
      document.hidden || document.visibilityState !== 'visible') return false;
  // Geometry alone can still describe a display:none/transparent ancestor
  // or an aria-hidden subtree. Fail closed rather than report that as visible.
  for (let node: HTMLElement | null = target; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (node.hidden || node.getAttribute('aria-hidden') === 'true' || style.display === 'none' ||
        style.visibility !== 'visible' || !Number.isFinite(Number(style.opacity)) || Number(style.opacity) <= 0) return false;
  }
  const f = feed.getBoundingClientRect(), r = target.getBoundingClientRect();
  const left = Math.max(0, f.left, r.left), top = Math.max(0, f.top, r.top);
  const right = Math.min(window.innerWidth, f.right, r.right), bottom = Math.min(window.innerHeight, f.bottom, r.bottom);
  if (![left, top, right, bottom, r.width, r.height].every(Number.isFinite) ||
      right - left < Math.min(8, r.width) || bottom - top < Math.min(24, r.height) ||
      right <= left || bottom <= top) return false;
  // A clipped/hidden/covered row is not a successful jump. A hit on the
  // exact target or its child is a local DOM observation, not input delivery.
  const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
  return !!hit && target.contains(hit) && target.isConnected && feed.contains(target);
}
