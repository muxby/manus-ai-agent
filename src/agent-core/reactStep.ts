// Model text is only a proposal. Parse the complete response, not prefixes of it.
export type ParsedReactStep =
  | { kind: 'action'; thought: string; action: string; actionInput: Record<string, unknown> }
  | { kind: 'final'; thought: string; finalAnswer: string }
  | { kind: 'invalid'; attemptedAction: boolean };

function unwrapFence(text: string, languages: string): string {
  const match = text.match(new RegExp('^```(?:' + languages + ')?[ \\t]*\\n([\\s\\S]*?)\\n[ \\t]*```$','i'));
  return match ? match[1].trim() : text;
}

export function parseReactStep(response: string): ParsedReactStep {
  const text = unwrapFence(response.replace(/\r\n?/g, '\n').trim(), 'text|plaintext|markdown');
  // Recognize line-leading control words even if the model changes case or
  // adds Markdown bullets, quotes, or emphasis. Never treat inline prose
  // or escaped newlines inside a JSON string as another directive.
  const headers = Array.from(text.matchAll(
    /^[ \t]*(?:>[ \t]*)?(?:[-*+][ \t]+)?(?:(\*{1,2}|__)(Thought|Action Input|Action|Final Answer|Observation)(?:\1[ \t]*:|[ \t]*:\1)|(Thought|Action Input|Action|Final Answer|Observation)[ \t]*:)[ \t]*/gim,
  ));
  const names = headers.map(header => (header[2] ?? header[3]).toLowerCase());
  const attemptedAction = names.some(name => ['action', 'action input', 'observation'].includes(name));
  const invalid: ParsedReactStep = { kind: 'invalid', attemptedAction };
  if (headers.length === 0 || text.slice(0, headers[0].index).trim()) return invalid;

  const values = headers.map((header, index) =>
    text.slice(header.index! + header[0].length, headers[index + 1]?.index ?? text.length).trim(),
  );
  const hasThought = names[0] === 'thought';
  const thought = hasThought ? values.shift()! : '';
  if (hasThought) names.shift();

  if (names.length === 1 && names[0] === 'final answer' && values[0]) {
    return { kind: 'final', thought, finalAnswer: values[0] };
  }
  if (names.length !== 2 || names[0] !== 'action' || names[1] !== 'action input'
    || !/^[\w.-]+$/.test(values[0])) return invalid;

  try {
    const actionInput: unknown = JSON.parse(unwrapFence(values[1], 'json'));
    if (typeof actionInput !== 'object' || actionInput === null || Array.isArray(actionInput)) return invalid;
    return { kind: 'action', thought, action: values[0], actionInput: actionInput as Record<string, unknown> };
  } catch {
    return invalid;
  }
}
