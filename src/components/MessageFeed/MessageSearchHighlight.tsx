import { Fragment } from 'react';

const markClass = 'bg-accent-purple/30 text-accent-purple rounded px-0.5';

// The query is literal text, not a user-provided regular expression. Keep the
// captured delimiter in split() so odd positions are the original matches.
function splitLiteralMatches(text: string, query: string): string[] {
  if (!query || query.length > text.length) return [text];
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try {
    return text.split(new RegExp(`(${literal})`, 'gi'));
  } catch {
    // A host may impose a regexp size limit. The safe fallback is plain text.
    return [text];
  }
}

/** Conversation content is untrusted; only React creates markup. */
export function MessageSearchHighlight({ text, query }: { text: string; query: string }) {
  return <>{splitLiteralMatches(text, query).map((part, index) => (
    index % 2 === 1
      ? <mark key={index} className={markClass}>{part}</mark>
      : <Fragment key={index}>{part}</Fragment>
  ))}</>;
}
