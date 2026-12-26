/** One bounded manual text operation. CRLF counts as a single delimiter;
 * CR and LF also delimit a line. Nothing else is trimmed or normalized. */
export type WorkflowSplitPort = 'first-line' | 'rest';
export type WorkflowSplitParts = Readonly<{ firstLine: string; rest: string }>;

export function splitWorkflowFirstLine(text: string): WorkflowSplitParts {
  const delimiter = /\r\n|\r|\n/u.exec(text);
  return Object.freeze(delimiter
    ? { firstLine: text.slice(0, delimiter.index), rest: text.slice(delimiter.index + delimiter[0].length) }
    : { firstLine: text, rest: '' });
}

/** Own only the expected data. Never read accessors/extra fields or forward
 * a supplied pair reference. Missing or changed output fails closed. */
export function validateWorkflowSplitOutput(output: unknown, text: string): WorkflowSplitParts | undefined {
  if (!output || typeof output !== 'object') return undefined;
  const expected = splitWorkflowFirstLine(text);
  try {
    const prototype = Object.getPrototypeOf(output);
    if (prototype !== Object.prototype && prototype !== null) return undefined;
    const keys = Reflect.ownKeys(output);
    if (keys.length !== 2 || !keys.includes('firstLine') || !keys.includes('rest')) return undefined;
    const first = Object.getOwnPropertyDescriptor(output, 'firstLine');
    const rest = Object.getOwnPropertyDescriptor(output, 'rest');
    if (!first?.enumerable || !rest?.enumerable || !Object.hasOwn(first, 'value') || !Object.hasOwn(rest, 'value') ||
        first.value !== expected.firstLine || rest.value !== expected.rest) return undefined;
    return expected;
  } catch { return undefined; }
}
