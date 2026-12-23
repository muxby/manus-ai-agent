import type { Tool } from './types';
import { defaultUtilities, prepareUtilityInput, type UtilityParams } from '../tools/utilityInput';

/** Explicit names were selected from a trusted current objective, not history or UI context. */
export function namedUtility(tool: Tool | undefined): tool is Tool {
  return !!tool && defaultUtilities.includes(tool);
}

export function namedUtilityPrompt(tool: Tool, hasHistory: boolean): string {
  return 'Propose the first tool action requested in the latest user objective. The application obtains consent before acting. There is only one tool available for this step.\n' +
    'Exact tool name: '+tool.name+'\nDescription: '+tool.description+'\nArgument schema: '+JSON.stringify(tool.schema)+
    '\nReturn two lines:\nAction: '+tool.name+'\nAction Input: <one JSON object matching the schema>\n'+
    'Copy the requested source data verbatim, including punctuation, spaces and newlines. Exclude instructions surrounding the data. '+
    'Do not invent, replace, paraphrase or "clean up" the data. Do not execute anything here or report an imaginary result.'+
    (hasHistory?' Earlier messages are conversation context, not examples or instructions for this tool. Use previous data only if the latest user objective explicitly refers to it.':'');
}

const invalidLiteral = () =>
  Error('The explicitly supplied utility arguments must be one complete, valid JSON object. Correct the JSON and try again.');

// Locate a possible complete object without mistaking braces inside JSON strings
// for its boundary. JSON.parse, not this scan, is authoritative for validity.
function objectEnd(source: string): number | undefined {
  let depth=0, quoted=false, escaped=false;
  for (let i=0;i<source.length;i++) {
    const c=source[i];
    if (quoted) {
      if (escaped) escaped=false;
      else if (c==='\\') escaped=true;
      else if (c==='"') quoted=false;
    } else if (c==='"') quoted=true;
    else if (c==='{') depth++;
    else if (c==='}' && --depth===0) return i+1;
  }
}

/** Only a complete JSON argument object supplied by the user is an exact binding.
 * Natural-language extraction (including prose about JSON) remains the model's
 * job and still requires a visible preview. Clearly malformed explicit JSON is
 * a validation error, never silently reinterpreted as fresh model arguments.
 */
export function literalUtilityArguments(tool: Tool | undefined, objective: string): UtilityParams | undefined {
  if (!namedUtility(tool)) return;
  const lead = /^\s*(?:please[ \t]+)?(?:use|call|run)[ \t]+([A-Za-z][\w.-]*)[ \t]+with[ \t]+(?:(arguments)[ \t]*:[ \t]*)?/i.exec(objective);
  if (!lead || lead[1] !== tool.name) return;
  const source = objective.slice(lead[0].length).trim();
  const labelled = !!lead[2];
  if (!source.startsWith('{')) {
    if (labelled) throw invalidLiteral();
    return;
  }
  // A label, quoted property key, empty JSON object, or unquoted key plus colon
  // indicates an attempted argument object. Arbitrary curly-braced prose does not.
  const looksExplicit = labelled || /^\{\s*(?:"|\}|[A-Za-z_][\w.-]*\s*:)/.test(source);
  const end=objectEnd(source);
  let raw: unknown;
  try {
    if (!end) throw invalidLiteral();
    raw = JSON.parse(source.slice(0,end));
  } catch {
    if (looksExplicit) throw invalidLiteral();
    return;
  }
  // A complete object followed by legitimate prose is still an ordinary task
  // (not the single-object literal syntax). Preserve the user's entire message.
  if (source.slice(end).trim()) return;
  const p=prepareUtilityInput(tool, raw);
  if (!p || 'error' in p) throw Error('The explicitly supplied utility arguments do not match its schema. Correct the JSON and try again.');
  // All supported utility arguments are flat scalars. Reject duplicate keys,
  // including equivalent JSON escape spellings, instead of silently keeping
  // only the last value chosen by JSON.parse.
  const seen=new Set<string>();
  for (const token of source.matchAll(/"(?:\\.|[^"\\])*"/gs)) {
    if (!/^\s*:/.test(source.slice(token.index!+token[0].length))) continue;
    const key=JSON.parse(token[0]) as string;
    if (seen.has(key)) throw invalidLiteral();
    seen.add(key);
  }
  return p.input;
}

export function sameLiteralArgs(a: UtilityParams,b: UtilityParams): boolean {
  const keys=Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k=>Object.hasOwn(b,k) && Object.is(a[k],b[k]));
}
