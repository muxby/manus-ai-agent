import type { Tool } from './types';
import { PrettyJsonTool, SlugifyTool, TextHashTool, TextTruncateTool, WordCountTool } from '../tools/utilities';

// Only these local, side-effect-free transforms depend entirely on their
// JSON input. A dynamically registered tool with the same name isn't one.
const pure = new Set<Tool>([PrettyJsonTool, SlugifyTool, TextHashTool, TextTruncateTool, WordCountTool]);
export function pureCallKey(tool: Tool | undefined, input: Record<string, unknown>): string | undefined {
  if (!tool || !pure.has(tool)) return;
  const keys=Object.keys(input);
  if (keys.length > 8) return;
  const entries: Array<[string,unknown]>=[];
  let chars=0;
  for (const k of keys.sort()) {
    const v=input[k];
    if (v!==null && typeof v!=='string' && typeof v!=='boolean'
        && !(typeof v==='number' && Number.isFinite(v) && !Object.is(v,-0))) return;
    chars+=k.length+(typeof v==='string' ? v.length : 16);
    if (chars>32768) return;
    entries.push([k,v]);
  }
  // Preserve string contents, scalar types and field presence. Don't hash,
  // log or store this outside the current run; it's never an approval token.
  return JSON.stringify([tool.name,entries]);
}
