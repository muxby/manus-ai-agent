// Fixed text repetition only, not a programmable loop body.
export const MIN_WORKFLOW_COPIES = 2;
export const MAX_WORKFLOW_COPIES = 4;

export function validWorkflowCopies(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) &&
    value >= MIN_WORKFLOW_COPIES && value <= MAX_WORKFLOW_COPIES;
}

// Count UTF-16 text units consistently with the existing workflow input cap.
// Call only after validating the copy count and checking the total length.
export function repeatedTextLength(text: string, copies: number): number {
  return text.length * copies + copies - 1;
}

export function repeatTextWithLF(text: string, copies: number): string {
  return text + ('\n' + text).repeat(copies - 1);
}
