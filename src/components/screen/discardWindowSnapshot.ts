// Local renderer lifetime only. This helper cannot capture, invoke the host,
// send data, or grant desktop input. Invalidate every reference before
// notifying abort listeners, so an old result cannot become current again.
type Slot<T> = { current: T | null };
type Lifetime<T extends { canvas: Pick<HTMLCanvasElement, 'width' | 'height'> }> = {
  request: Slot<AbortController>;
  extraction: Slot<AbortController>;
  frame: Slot<T>;
  host: Slot<Pick<HTMLElement, 'replaceChildren'>>;
};

// A late picker, decoder or OCR callback may still settle after discard.
// Compare exact controller object identity as well as its abort state.
export function isCurrentWindowWork(slot: Slot<AbortController>, controller: AbortController) {
  return slot.current === controller && !controller.signal.aborted;
}

export function discardWindowSnapshot<T extends { canvas: Pick<HTMLCanvasElement, 'width' | 'height'> }>(
  { request, extraction, frame, host }: Lifetime<T>,
) {
  const oldRequest = request.current;
  const oldExtraction = extraction.current;
  const oldFrame = frame.current;
  request.current = null;
  extraction.current = null;
  frame.current = null;
  try {
    if (oldFrame) {
      oldFrame.canvas.width = 0;
      oldFrame.canvas.height = 0;
    }
    host.current?.replaceChildren();
  } finally {
    // Clearing the renderer does not forcibly dismiss an OS picker; the
    // existing capture adapter retains its slot until the host settles.
    oldRequest?.abort();
    oldExtraction?.abort();
  }
}
