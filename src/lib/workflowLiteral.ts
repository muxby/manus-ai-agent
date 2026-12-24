export const MAX_WORKFLOW_LITERAL = 128;

/** Single-line literal only: no regex, script, or invisible direction controls.
 * Empty is allowed for editing/persistence, never for execution.
 */
export function validWorkflowLiteral(value: unknown, allowEmpty = false): value is string {
  return typeof value === 'string' && value.length <= MAX_WORKFLOW_LITERAL &&
    (allowEmpty || value.length > 0) && !/[\u0000-\u001f\u007f-\u009f\u061c\u200e-\u200f\u2028-\u202e\u2066-\u2069]/u.test(value);
}

/** Keep matching lines exactly, including spaces and duplicate lines, in
 * original order. Only newline convention is normalized. The literal is data.
 */
export function keepWorkflowMatchingLines(text: string, literal: string): string {
  return text.split(/\r\n?|\n/u).filter(line => line.includes(literal)).join('\n');
}
