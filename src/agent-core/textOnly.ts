import type { ModelProvider } from './os';
import { REVIEW_TEAM_DIRECTIVE } from './reviewTeam';
import { parseReactStep } from './reactStep';
import { requestedScalar, readScalar } from './scalarAnswer';
import { PRIOR_CONVERSATION_NOTICE, type PriorConversationMessage } from './sessionHistory';

const PREFIX = 'Manus composer payload: text-only/v1\n';
type ReviewMode = 'Review' | 'Research';

export interface TextOnlyRequest {
  objective: string;
  reviewMode?: ReviewMode;
  omittedAttachments: boolean;
}

const textDirective = /^\/text(?:-only)?(?=\s|$)/i;

export function composerTextOnly(
  value: string,
  mode: string,
  omittedAttachments: boolean,
): string | undefined {
  // This is called with the user's composer input, not a mixed command brief,
  // model text, workspace file text, tool results, or attachment metadata.
  const text = value.trim();
  if (!text) return undefined;
  const beforeText = REVIEW_TEAM_DIRECTIVE.exec(text)?.[0];
  const remainder = beforeText ? text.slice(beforeText.length).trimStart() : text;
  const explicit = textDirective.exec(remainder)?.[0];
  const objective = explicit
    ? [beforeText, remainder.slice(explicit.length).trimStart()].filter(Boolean).join(' ')
    : text;
  const controlText = remainder
    .replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`/g, ' [quoted] ')
    .replace(/"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|(?<![\p{L}\p{N}])'[^'\n]*'(?![\p{L}\p{N}])/gu, ' [quoted] ');
  const noTools = /(?:^|[.!?]\s+|\n)(?:please\s+)?(?:no (?:external )?tools|(?:do not|don't|never) (?:use|call|run) (?:any )?tools|(?:answer|reply|respond) without (?:using )?(?:any )?tools)(?=[.!?](?:\s|$)|\s*$)/i.test(controlText);
  if (!explicit && !noTools) return undefined;
  return PREFIX + JSON.stringify({
    objective,
    reviewMode: mode === 'Review' || mode === 'Research' ? mode : undefined,
    omittedAttachments,
  } satisfies TextOnlyRequest);
}

export function decodeTextOnly(payload: string): TextOnlyRequest | undefined {
  if (!payload.startsWith(PREFIX)) return undefined;
  let data: unknown;
  try { data = JSON.parse(payload.slice(PREFIX.length)); }
  catch { throw Error('Invalid text-only task. Please submit it again.'); }
  if (!data || typeof data !== 'object' || !('objective' in data)
    || typeof data.objective !== 'string'
    || !('omittedAttachments' in data) || typeof data.omittedAttachments !== 'boolean'
    || ('reviewMode' in data && data.reviewMode !== 'Review' && data.reviewMode !== 'Research')) {
    // Never silently fall back to running tools for a broken text-only task.
    throw Error('Invalid text-only task. Please submit it again.');
  }
  return data as TextOnlyRequest;
}

export async function answerTextOnly(
  request: TextOnlyRequest, objective: string, provider: ModelProvider, signal: AbortSignal,
  history: readonly PriorConversationMessage[] = [],
): Promise<string> {
  signal.throwIfAborted();
  let output = '';
  const scalar = requestedScalar(objective);
  const system = 'Answer the user directly in plain text. You do not have access to tools, files, apps, or the network. '+
    'Do not output tool commands or claim you used a tool. If the answer needs information not supplied here, say what is missing.'+
    (request.omittedAttachments ? ' The user attached files, but their contents were not provided to this text-only run.' : '') +
    (history.length ? ' ' + PRIOR_CONVERSATION_NOTICE : '') +
    (scalar ? ' Return your answer as one JSON '+scalar+' without a label, quotation marks or explanation. If the requested value cannot be determined from the question and available context, return null instead of guessing.' : '');
  for await (const chunk of provider.chat([{role:'system',content:system},...history,{role:'user',content:objective}],
    scalar ? {signal, scalar} : {signal})) {
    signal.throwIfAborted();
    if (chunk.type === 'error') throw Error('The model could not answer this text-only task.');
    if (chunk.type !== 'text' || !chunk.text) continue;
    output += chunk.text;
    if (output.length > 8192) throw Error('The text-only answer exceeded its size limit.');
  }
  signal.throwIfAborted();
  const step = parseReactStep(output);
  if (step.kind === 'action' || (step.kind === 'invalid' && step.attemptedAction)) {
    throw Error('The model tried to call a tool in a text-only task. No tool was run.');
  }
  if (scalar) return readScalar(output, scalar);
  const answer = step.kind === 'final' ? step.finalAnswer : output.trim();
  if (!answer || /^Thought\s*:/i.test(answer)) {
    throw Error('The model did not return a text-only answer.');
  }
  return answer;
}
