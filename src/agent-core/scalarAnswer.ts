// Restricted to an explicit, standalone final instruction in the user's own
// text-only objective. Do not infer contracts from history, examples or tools.
export type ScalarType = 'number' | 'integer' | 'boolean';

export function requestedScalar(objective: string): ScalarType | undefined {
  // Decline ambiguous quoted/code/blockquoted examples, including unclosed
  // quotes. An apostrophe inside a word (e.g. "What's") isn't a quotation.
  if (/["“”‘\x60]|(?<!\p{L})'|'(?!\p{L})|(?:^|\n)\s*>/u.test(objective)) return;
  const match=/(?:[.?!][ \t]+|\n)(?:please[ \t]+)?(?:answer|respond|reply|return)[ \t]+(?:with[ \t]+only|only[ \t]+with|only)[ \t]+(?:(?:a|an|the|one)[ \t]+)?(number|integer|boolean)[.!]?[ \t]*$/i.exec(objective.trimEnd());
  return match && objective.slice(0, match.index).trim() ? match[1].toLowerCase() as ScalarType : undefined;
}

export function scalarSchema(type?: ScalarType, strict = false) {
  // Only app-owned schemas; never forward model/user-authored schemas/options.
  if (type === 'number' || type === 'integer' || type === 'boolean') {
    return strict ? {type} : { anyOf: [{type}, {type:'null'}] };
  }
}

export function readScalar(raw: string, type: ScalarType): string {
  const text=raw.trim();
  if (text === 'null') throw Error('The model could not determine the requested value.');
  const ok=type === 'boolean' ? /^(?:true|false)$/.test(text)
    : type === 'integer' ? /^-?(?:0|[1-9]\d*)$/.test(text)
    : /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text);
  if (!ok) throw Error('The model did not return the requested single '+type+'.');
  // Never recompute, guess or round the model's answer.
  return text;
}
