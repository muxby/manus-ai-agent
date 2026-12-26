import { describe, expect, it, vi } from 'vitest';
import { cancelWindowTextExtraction, discardWindowSnapshot, finishWindowTextExtraction, isCurrentWindowWork } from '../../src/components/screen/discardWindowSnapshot';

function lifetime() {
  const canvas = { width: 320, height: 180 };
  const frame = { canvas };
  const request = new AbortController();
  const extraction = new AbortController();
  const replaceChildren = vi.fn();
  const slots = { request: {current: request as AbortController | null}, extraction: {current: extraction as AbortController | null},
    frame: {current: frame as typeof frame | null}, host: {current: {replaceChildren} } };
  return { canvas, frame, request, extraction, replaceChildren, slots };
}

describe('discard the current local preview without a new capture', () => {
  it('clears exact canvas and refs before notifying pending capture and extraction listeners', () => {
    const f = lifetime();
    const afterRevocation = vi.fn(() => {
      expect(f.slots.request.current).toBeNull();
      expect(f.slots.extraction.current).toBeNull();
      expect(f.slots.frame.current).toBeNull();
      expect(f.canvas).toEqual({width: 0, height: 0});
      expect(f.replaceChildren).toHaveBeenCalledOnce();
    });
    f.request.signal.addEventListener('abort',afterRevocation);
    f.extraction.signal.addEventListener('abort',afterRevocation);
    discardWindowSnapshot(f.slots);
    expect(afterRevocation).toHaveBeenCalledTimes(2);
    expect(f.request.signal.aborted).toBe(true);
    expect(f.extraction.signal.aborted).toBe(true);
    expect(f.replaceChildren).toHaveBeenCalledWith();
  });
  it('repeated discard is safe, cannot reactivate either old job, and leaves the next new job independent', () => {
    const f = lifetime();
    discardWindowSnapshot(f.slots);
    discardWindowSnapshot(f.slots);
    expect(f.request.signal.aborted).toBe(true);
    expect(f.extraction.signal.aborted).toBe(true);
    const next = lifetime();
    f.slots.request.current = next.request;
    f.slots.extraction.current = next.extraction;
    f.slots.frame.current = next.frame;
    expect(next.request.signal.aborted).toBe(false);
    expect(next.extraction.signal.aborted).toBe(false);
    expect(next.canvas).toEqual({width: 320, height: 180});
    discardWindowSnapshot(f.slots);
    expect(next.request.signal.aborted).toBe(true);
    expect(next.extraction.signal.aborted).toBe(true);
    expect(next.canvas).toEqual({width: 0, height: 0});
  });
  it('rejects late old capture and OCR completions after discard and exact replacement, even if their promises resolve', async () => {
    const f = lifetime();
    const receive = vi.fn();
    let finishCapture!: () => void, finishRead!: () => void;
    const pendingCapture = new Promise<void>(resolve => { finishCapture = resolve; });
    const pendingRead = new Promise<void>(resolve => { finishRead = resolve; });
    const lateCapture = pendingCapture.then(() => { if (isCurrentWindowWork(f.slots.request, f.request)) receive('old-capture'); });
    const lateRead = pendingRead.then(() => { if (isCurrentWindowWork(f.slots.extraction, f.extraction)) receive('old-read'); });
    expect(isCurrentWindowWork(f.slots.request,f.request)).toBe(true);
    expect(isCurrentWindowWork(f.slots.extraction,f.extraction)).toBe(true);
    discardWindowSnapshot(f.slots);
    const next = lifetime();
    f.slots.request.current = next.request;
    f.slots.extraction.current = next.extraction;
    f.slots.frame.current = next.frame;
    finishCapture(); finishRead();
    await Promise.all([lateCapture,lateRead]);
    expect(receive).not.toHaveBeenCalled();
    expect(isCurrentWindowWork(f.slots.request,next.request)).toBe(true);
    expect(isCurrentWindowWork(f.slots.extraction,next.extraction)).toBe(true);
    // Re-inserting an old controller cannot resurrect an already aborted job.
    f.slots.request.current = f.request;
    expect(isCurrentWindowWork(f.slots.request,f.request)).toBe(false);
  });
  it('revokes pending work even if renderer removal fails', () => {
    const f = lifetime();
    f.replaceChildren.mockImplementation(() => { throw new Error('synthetic DOM fixture'); });
    expect(() => discardWindowSnapshot(f.slots)).toThrow('synthetic DOM fixture');
    expect(f.slots.frame.current).toBeNull();
    expect(f.request.signal.aborted).toBe(true);
    expect(f.extraction.signal.aborted).toBe(true);
    expect(f.canvas).toEqual({width: 0, height: 0});
  });
});


describe('cancel only local text extraction while retaining the still', () => {
  it('keeps the aborted exact owner through cleanup, leaves the frame and picker untouched, and rejects its late result', async () => {
    const f = lifetime();
    const received = vi.fn();
    let complete!: () => void;
    const old = new Promise<void>(resolve => { complete = resolve; });
    const late = old.then(() => {
      if (isCurrentWindowWork(f.slots.extraction, f.extraction)) received();
    });
    let aborts = 0;
    f.extraction.signal.addEventListener('abort', () => {
      aborts++;
      expect(f.slots.extraction.current).toBe(f.extraction);
      expect(isCurrentWindowWork(f.slots.extraction, f.extraction)).toBe(false);
      expect(f.slots.frame.current).toBe(f.frame);
      expect(f.slots.request.current).toBe(f.request);
    });
    expect(cancelWindowTextExtraction(f.slots.extraction)).toBe(true);
    expect(cancelWindowTextExtraction(f.slots.extraction)).toBe(false);
    expect(aborts).toBe(1);
    expect(f.slots.extraction.current).toBe(f.extraction);
    expect(f.canvas).toEqual({ width: 320, height: 180 });
    expect(f.request.signal.aborted).toBe(false);
    expect(f.replaceChildren).not.toHaveBeenCalled();
    complete();
    await late;
    expect(received).not.toHaveBeenCalled();
    expect(finishWindowTextExtraction(f.slots.extraction, f.extraction)).toBe(true);
    expect(f.slots.extraction.current).toBeNull();
    expect(cancelWindowTextExtraction(f.slots.extraction)).toBe(false);
    const retry = new AbortController();
    f.slots.extraction.current = retry;
    expect(finishWindowTextExtraction(f.slots.extraction, f.extraction)).toBe(false);
    expect(isCurrentWindowWork(f.slots.extraction, retry)).toBe(true);
  });

  it('does not let a cancelled old extraction release a replacement after full discard', () => {
    const f = lifetime();
    expect(cancelWindowTextExtraction(f.slots.extraction)).toBe(true);
    discardWindowSnapshot(f.slots);
    const next = lifetime();
    f.slots.extraction.current = next.extraction;
    f.slots.frame.current = next.frame;
    expect(finishWindowTextExtraction(f.slots.extraction, f.extraction)).toBe(false);
    expect(isCurrentWindowWork(f.slots.extraction, next.extraction)).toBe(true);
    expect(f.canvas).toEqual({ width: 0, height: 0 });
    expect(next.canvas).toEqual({ width: 320, height: 180 });
  });
});
