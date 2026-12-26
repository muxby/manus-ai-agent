import { describe, expect, it } from 'vitest';
import { claimNativePreviewStatus, finishNativePreviewStatus, type NativePreviewStatusLease } from '../../src/components/screen/nativePreviewStatusLease';

const a = Symbol('review A'), b = Symbol('review B');
const live = (review: symbol | null = a, sessionId: string | null = 'owner A', workspace = true) => ({ review, sessionId, workspace });
const slot = () => ({ current: null as NativePreviewStatusLease | null });

describe('native read-only status request lease', () => {
  it('claims only the exact current review and owner, including a legitimate null session', () => {
    const state = slot();
    expect(claimNativePreviewStatus(state, a, 'owner A', false, live(b))).toBeNull();
    expect(claimNativePreviewStatus(state, a, 'owner A', false, live(a, 'owner B'))).toBeNull();
    expect(claimNativePreviewStatus(state, a, 'owner A', false, live(a, 'owner A', false))).toBeNull();
    expect(state.current).toBeNull();
    const lease = claimNativePreviewStatus(state, a, null, false, live(a, null))!;
    expect(lease).toEqual({ review: a, sessionId: null, retry: false });
    expect(claimNativePreviewStatus(state, a, null, true, live(a, null))).toBeNull();
    expect(finishNativePreviewStatus(state, lease, live(a, null))).toBe(true);
    expect(state.current).toBeNull();
  });
  it('rejects a late old completion after a new explicit review even with the same owner', () => {
    const state = slot();
    const initial = claimNativePreviewStatus(state, a, 'owner A', false, live())!;
    expect(finishNativePreviewStatus(state, initial, live())).toBe(true);
    const old = claimNativePreviewStatus(state, a, 'owner A', true, live())!;
    state.current = null; // synchronous review retirement before a React commit
    const fresh = claimNativePreviewStatus(state, b, 'owner A', false, live(b))!;
    expect(finishNativePreviewStatus(state, old, live(b))).toBe(false);
    expect(state.current).toBe(fresh);
    expect(finishNativePreviewStatus(state, { ...fresh }, live(b))).toBe(false);
    expect(state.current).toBe(fresh);
    expect(finishNativePreviewStatus(state, fresh, live(b))).toBe(true);
    expect(finishNativePreviewStatus(state, fresh, live(b))).toBe(false);
  });
  it('never publishes after closure, or a different view or session, even without retirement notification', () => {
    for (const scope of [live(null), live(a, 'owner B'), live(a, 'owner A', false)]) {
      const state = slot();
      const pending = claimNativePreviewStatus(state, a, 'owner A', true, live())!;
      expect(finishNativePreviewStatus(state, pending, scope)).toBe(false);
      expect(state.current).toBeNull();
    }
  });
});
