import type { Tool } from './types';
import {prepareFlatSchema,requireFlatJsonText} from '../lib/localFlatJsonSchema';
import {textDigestBytes} from '../lib/localTextDigest';
import {
  Base64DecodeTool, Base64EncodeTool, ColorConvertTool, GenerateRandomFloatTool, GenerateRandomIntTool,
  HtmlToTextTool, JsonSchemaValidateTool, NumberBaseConvertTool, PrettyJsonTool, SlugifyTool, TextDiffTool, TextHashTool, TextTruncateTool,
  UrlParseTool, ValidateJsonTool, WordCountTool,
} from './utilities';

export const defaultUtilities: readonly Tool[] = [
  WordCountTool, SlugifyTool, PrettyJsonTool, ValidateJsonTool, JsonSchemaValidateTool, Base64EncodeTool, Base64DecodeTool,
  TextHashTool, TextDiffTool, TextTruncateTool, HtmlToTextTool, NumberBaseConvertTool, ColorConvertTool, UrlParseTool,
  GenerateRandomIntTool, GenerateRandomFloatTool,
];

export type UtilityParams = Readonly<Record<string, string | number | boolean>>;
type Prepared = { input: UtilityParams; json: string } | { error: string };

// Only the statically offered, flat JSON utility contracts are supported.
// Never preview an unknown implementation, filesystem data, or raw input from a rejected call.
export function prepareUtilityInput(tool: Tool, value: unknown): Prepared | undefined {
  if (!defaultUtilities.includes(tool)) return;
  const invalid = (reason: string) => ({ error: 'Invalid input for ' + tool.name + ': ' + reason + '. The tool did not run.' });
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![null, Object.prototype].includes(Object.getPrototypeOf(value))) return invalid('expected a JSON object');

  const { properties, required } = tool.schema;
  const keys = Reflect.ownKeys(value);
  if (keys.some(k => typeof k !== 'string' || !Object.hasOwn(properties, k))) return invalid('use only the fields in the advertised schema');
  for (const key of required) if (!Object.hasOwn(value, key)) return invalid('missing required field ' + key);
  const snapshot: Record<string, string | number | boolean> = Object.create(null);
  for (const key of Object.keys(properties)) {
    if (!Object.hasOwn(value, key)) continue;
    const d = Object.getOwnPropertyDescriptor(value, key)!;
    if (!d.enumerable || !Object.hasOwn(d, 'value')) return invalid('expected JSON field ' + key);
    const item: unknown = d.value;
    const field = properties[key];
    switch (field.type) {
      case 'string':
        if (typeof item !== 'string') return invalid(key + ' must be a string');
        // Never expand an unbounded string just to count code points.
        if (item.length > field.maxLength * 2 || Array.from(item).length > field.maxLength)
          return invalid(key + ' exceeds its advertised character limit');
        break;
      case 'integer':
        if (!Number.isSafeInteger(item)) return invalid(key + ' must be a safe integer');
        break;
      case 'number':
        if (typeof item !== 'number' || !Number.isFinite(item)) return invalid(key + ' must be a finite number');
        break;
      case 'boolean':
        if (typeof item !== 'boolean') return invalid(key + ' must be a boolean');
        break;
      default: return invalid('unsupported input schema');
    }
    if (field.enum && !field.enum.includes(item)) return invalid(key + ' must use a listed value');
    if (typeof item === 'number' && (item < field.minimum || item > field.maximum))
      return invalid(key + ' is outside the allowed range');
    snapshot[key] = Object.is(item, -0) ? 0 : item as string | number | boolean;
  }
  if (tool === JsonSchemaValidateTool) {
    try {prepareFlatSchema(snapshot.schemaStr); requireFlatJsonText(snapshot.dataStr);}
    catch {return invalid('use a supported bounded flat object schema and JSON data text');}
  }
  if (tool === TextHashTool) {
    try { textDigestBytes(snapshot.content); }
    catch { return invalid('content must be valid Unicode text of at most 4,096 UTF-8 bytes'); }
  }
  if (tool === GenerateRandomIntTool || tool === GenerateRandomFloatTool) {
    const min = Number(snapshot.min ?? 0);
    const max = Number(snapshot.max ?? (tool === GenerateRandomIntTool ? 2147483647 : 1));
    if (min > max || !Number.isFinite(max - min) ||
        (tool === GenerateRandomIntTool && !Number.isSafeInteger(max - min + 1)))
      return invalid('min and max must define a representable ascending range');
  }
  // Previews of a proposal must not diverge from the arguments that run:
  // the registry executes this immutable scalar copy, never the caller's mutable object.
  const input = Object.freeze(snapshot);
  // Escape bidirectional overrides/invisible controls in the display only. JSON.parse restores the original.
  const json = JSON.stringify(input, null, 2).replace(/[\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g,
    c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  return { input, json };
}
