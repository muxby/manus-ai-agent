/** Preflight only the plain text from an explicit textarea paste event.
 * Textarea lengths and selection offsets use UTF-16 code units; its value
 * normalizes CRLF and CR to LF. Never insert, truncate, or retain paste data. */
export function workflowPasteExceedsLimit(currentLength: number, start: number, end: number, pasted: string, limit: number): boolean {
  if (![currentLength, start, end, limit].every(Number.isSafeInteger) || currentLength < 0 ||
      start < 0 || end < start || end > currentLength || limit < 0) return true;
  const available = limit - (currentLength - (end - start));
  if (available < 0) return true;
  if (pasted.length <= available) return false;
  // Count only until the first excess code unit; do not allocate a normalized
  // copy of a potentially large paste. CRLF occupies one textarea code unit.
  let length = 0;
  for (let i = 0; i < pasted.length; i++) {
    if (pasted[i] === '\r' && pasted[i + 1] === '\n') i++;
    if (++length > available) return true;
  }
  return false;
}
