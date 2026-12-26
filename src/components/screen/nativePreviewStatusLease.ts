// Renderer-only status request ownership. No capture, approval, or OS action.
export type NativePreviewStatusLease = Readonly<{ review: symbol; sessionId: string | null; retry: boolean }>;
type Slot = { current: NativePreviewStatusLease | null };
type Scope = { review: symbol | null; sessionId: string | null; workspace: boolean };

export function claimNativePreviewStatus(slot: Slot, review: symbol, sessionId: string | null, retry: boolean, current: Scope) {
  if (slot.current || !current.workspace || current.review !== review || current.sessionId !== sessionId) return null;
  const lease = { review, sessionId, retry };
  slot.current = lease;
  return lease;
}

export function finishNativePreviewStatus(slot: Slot, lease: NativePreviewStatusLease, current: Scope) {
  if (slot.current !== lease) return false;
  slot.current = null;
  return current.workspace && current.review === lease.review && current.sessionId === lease.sessionId;
}
