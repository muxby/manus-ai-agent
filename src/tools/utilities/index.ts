import { MAX_TEXT_DIGEST_BYTES } from '../../lib/localTextDigest';
import { MAX_FLAT_JSON_BYTES } from '../../lib/localFlatJsonSchema';
import { MAX_BASE64_CHARS, MAX_BASE64_TEXT_BYTES, MAX_COLOR_CHARS, MAX_INTEGER_CHARS } from '../../lib/localConversions';
import { Tool, ToolContext, ToolResult } from '../types';
import { invoke, util } from '../../lib/tauri';

const UTILITY_TEXT_LIMIT = 8192;

export const RegexMatchTool: Tool = {
  name: 'Utility.regexMatch',
  description:
    'Find all matches of a regular expression pattern within a text. ' +
    'Supports regex flags like "i" for case-insensitive. Returns match positions and captured groups.',
  category: 'System',
  schema: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'Regex pattern (ECMAScript syntax)' },
      text: { type: 'string', description: 'Text to search within' },
      flags: { type: 'string', description: 'Regex flags, e.g. "i" for case-insensitive' },
    },
    required: ['pattern', 'text'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const result = await util.regexMatch(input.pattern, input.text, input.flags);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const GeneratePasswordTool: Tool = {
  name: 'Utility.generatePassword',
  description:
    'Generate a cryptographically random password. Default length: 24 characters. ' +
    'Uses a mix of lowercase, uppercase, digits, and special characters.',
  category: 'System',
  schema: {
    type: 'object',
    properties: {
      length: { type: 'number', description: 'Password length (8–128, default: 24)' },
      includeSpecial: { type: 'boolean', description: 'Include special characters (default: true)' },
    },
    required: [],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const password = await util.generatePassword(input.length, input.includeSpecial);
      return { success: true, output: password, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const GenerateUuidTool: Tool = {
  name: 'Utility.generateUuid',
  description: 'Generate a random UUID v4 string. Useful for creating unique identifiers.',
  category: 'System',
  schema: { type: 'object', properties: {}, required: [] },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(_: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const uuid = await util.generateUuid();
      return { success: true, output: uuid, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const PrettyJsonTool: Tool = {
  name: 'Utility.prettyJson',
  description:
    'Format and pretty-print a JSON string with proper indentation. ' +
    'Useful for formatting minified JSON or cleaning up programmatically generated JSON.',
  category: 'System',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      input: { type: 'string', maxLength: UTILITY_TEXT_LIMIT, description: 'JSON string to format' },
    },
    required: ['input'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const result = await util.prettyJson(input.input);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const ValidateJsonTool: Tool = {
  name: 'Utility.validateJson',
  description:
    "Validate a JSON string and return structural information about it — " +
    "whether it is valid, root type, total parsed object properties (counted separately in each object, excluding array indices), and maximum container depth (scalar 0, root object or array 1).",
  category: 'System',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      input: { type: 'string', maxLength: UTILITY_TEXT_LIMIT, description: 'JSON string to validate' },
    },
    required: ['input'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const result = await util.validateJson(input.input);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const Base64EncodeTool: Tool = {
  name: 'Utility.base64Encode',
  description:
    'Encode up to 6,144 UTF-8 bytes as padded standard Base64, or unpadded URL-safe Base64.',
  category: 'System',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      content: { type: 'string', maxLength: MAX_BASE64_TEXT_BYTES, description: 'Valid Unicode text, up to 6,144 UTF-8 bytes' },
      urlSafe: { type: 'boolean', description: 'Use URL-safe base64 (default: false)' },
    },
    required: ['content'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const result = await util.base64Encode(input.content, input.urlSafe);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const Base64DecodeTool: Tool = {
  name: 'Utility.base64Decode',
  description:
    'Decode a base64-encoded string back to plain text. ' +
    'Accepts canonical standard or URL-safe Base64, padded or unpadded; rejects whitespace and non-UTF-8 data.',
  category: 'System',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      input: { type: 'string', maxLength: MAX_BASE64_CHARS, description: 'Encoded UTF-8 text, at most 8,192 Base64 characters' },
    },
    required: ['input'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const result = await util.base64Decode(input.input);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const TextHashTool: Tool = {
  name: 'Utility.textHash',
  description:
    'Compute SHA-256 of exactly the supplied Unicode text encoded as UTF-8 (up to 4 KiB). ' +
    'Returns the real digest as 64 lowercase hexadecimal characters. Whitespace and line endings are preserved; no normalization. ' +
    'Use only for nonsecret text integrity checks. Do not supply passwords, keys or tokens; task input and output may appear in the session and configured model.',
  category: 'System',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      content: { type: 'string', maxLength: MAX_TEXT_DIGEST_BYTES, description: 'Exact nonsecret Unicode text (up to 4,096 UTF-8 bytes)' },
      algorithm: { type: 'string', maxLength: 6, enum:['sha256'], description: 'Only sha256 is supported (the default)' },
    },
    required: ['content'],
  },
  requiresConfirmation: true,
  isDestructive: false,
  async execute(input: {content:string;algorithm?:string}, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      context.signal.throwIfAborted();
      const result = await util.textHash(input.content, input.algorithm);
      context.signal.throwIfAborted();
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (error) {
      return { success: false, output: null, error: context.signal.aborted ? 'Tool execution cancelled.' :
        error instanceof Error ? error.message : 'SHA-256 failed; no digest was produced.', duration_ms: Date.now() - startTime };
    }
  },
};

export const TextDiffTool: Tool = {
  name: 'Utility.textDiff',
  description:
    'Compare two text strings and show their differences line-by-line. ' +
    'Uses + for insertions, - for deletions, and space for unchanged lines. ' +
    'Useful for code review, document comparison, and debugging text changes.',
  category: 'System',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      textA: { type: 'string', maxLength: UTILITY_TEXT_LIMIT, description: 'Original / left text' },
      textB: { type: 'string', maxLength: UTILITY_TEXT_LIMIT, description: 'Modified / right text' },
    },
    required: ['textA', 'textB'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const result = await util.textDiff(input.textA, input.textB);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const WordCountTool: Tool = {
  name: 'Utility.wordCount',
  description: 'Count whitespace-separated words in a text string. Returns a single number.',
  category: 'System',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      text: { type: 'string', maxLength: UTILITY_TEXT_LIMIT, description: 'Text to analyze' },
    },
    required: ['text'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const result = await util.wordCount(input.text);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const SlugifyTool: Tool = {
  name: 'Utility.slugify',
  description:
    'Convert any text into a URL-friendly slug. ' +
    'Lowercases, removes non-alphanumeric characters (except spaces and hyphens), ' +
    'collapses multiple spaces/hyphens, and trims leading/trailing separators.',
  category: 'System',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      text: { type: 'string', maxLength: UTILITY_TEXT_LIMIT, description: 'Text to slugify' },
    },
    required: ['text'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const result = await util.slugify(input.text);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const TextTruncateTool: Tool = {
  name: 'Utility.textTruncate',
  description:
    'Truncate to at most the specified number of Unicode code points (including any suffix). ' +
    'A suffix defaults to "..." and is shortened if necessary to stay within the limit.',
  category: 'System',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      text: { type: 'string', maxLength: UTILITY_TEXT_LIMIT, description: 'Text to truncate' },
      maxLength: { type: 'integer', minimum: 0, description: 'Maximum total Unicode code points, including suffix' },
      suffix: { type: 'string', maxLength: UTILITY_TEXT_LIMIT, description: 'Suffix to append when truncated (default: "...")' },
    },
    required: ['text', 'maxLength'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const result = await util.textTruncate(input.text, input.maxLength, input.suffix);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const DetectLanguageTool: Tool = {
  name: 'Utility.detectLanguage',
  description:
    'Detect the language of a text string using n-gram pattern matching. ' +
    'Supports English, Spanish, French, and German. Returns the detected language ' +
    'and a confidence score based on the number of matched language patterns.',
  category: 'System',
  schema: {
    type: 'object',
    properties: {
      text: { type: 'string', description: 'Text to analyze (minimum 50 characters for best accuracy)' },
    },
    required: ['text'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const result = await util.detectLanguage(input.text);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const HtmlToTextTool: Tool = {
  name: 'Utility.htmlToText',
  description:
    'Convert a well-formed basic HTML text fragment, not a full document or renderer. Supports common headings, paragraphs, lists, tables and inline text. ' +
    'Removes nav/header/footer/script/style blocks, ignores attributes, collapses whitespace and decodes semicolon-terminated amp/lt/gt/quot/apos/nbsp and common numeric entities. Other entities remain literal. ' +
    'Unsupported/malformed markup fails. No CSS visibility, sanitization or resource loading.',
  category: 'System',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      html: { type: 'string', maxLength: UTILITY_TEXT_LIMIT, description: 'Balanced basic HTML fragment (not arbitrary browser HTML)' },
    },
    required: ['html'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const result = await util.htmlToText(input.html);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const NumberBaseConvertTool: Tool = {
  name: 'Utility.numberBaseConvert',
  description:
    'Convert an integer exactly between binary, octal, decimal and hex. ' +
    'Accepts an optional sign. An omitted source base is inferred from 0x/0b/0o or defaults to decimal. Nondecimal results include a prefix.',
  category: 'System',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      input: { type: 'string', maxLength: MAX_INTEGER_CHARS, description: 'Integer string, optionally signed or prefixed' },
      fromBase: { type: 'integer', enum: [2, 8, 10, 16], description: 'Source base (otherwise infer prefix, or use decimal)' },
      toBase: { type: 'integer', enum: [2, 8, 10, 16], description: 'Target base (2, 8, 10, 16, default: 16)' },
    },
    required: ['input'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const result = await util.numberBaseConvert(input.input, input.fromBase, input.toBase);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const CronNextFireTool: Tool = {
  name: 'Utility.cronNextFire',
  description:
    'Parse a 5-field cron expression and compute its next N firing times. ' +
    'Cron format: minute hour day month weekday. Supports *, ranges (1-5), ' +
    'steps (*/5), and lists (1,3,5). Defaults to next 5 fire times.',
  category: 'System',
  schema: {
    type: 'object',
    properties: {
      expression: { type: 'string', description: 'Cron expression, e.g. "0 9 * * 1-5" (9am weekdays)' },
      count: { type: 'number', description: 'Number of upcoming fire times to return (default: 5)' },
    },
    required: ['expression'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const result = await util.cronNextFire(input.expression, input.count);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const ColorConvertTool: Tool = {
  name: 'Utility.colorConvert',
  description:
    'Convert colors between formats: HEX (#RRGGBB), RGB(r,g,b), HSL(h,s%,l%), HSV(h,s%,v%). ' +
    'Use comma-separated channels; hue 0–360, saturation/lightness/value 0–100%. No alpha or named colors.',
  category: 'System',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      color: { type: 'string', maxLength: MAX_COLOR_CHARS, description: '#RRGGBB, rgb(integer,integer,integer), hsl() or hsv()' },
      targetFormat: { type: 'string', maxLength: 3, enum: ['hex', 'rgb', 'hsl', 'hsv'], description: 'Target format: hex, rgb, hsl, or hsv' },
    },
    required: ['color', 'targetFormat'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const result = await util.colorConvert(input.color, input.targetFormat);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const UrlParseTool: Tool = {
  name: 'Utility.urlParse',
  description:
    'Parse an absolute HTTP(S) URL without credentials or whitespace using standard URL normalization. Return host, hostname, nondefault port, path, query, repeated query parameters, and fragment. No network access.',
  category: 'System',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      url: { type: 'string', maxLength: UTILITY_TEXT_LIMIT, description: 'Absolute credential-free HTTP(S) URL' },
    },
    required: ['url'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const result = await util.urlParse(input.url);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const UrlShortenTool: Tool = {
  name: 'Utility.urlShorten',
  description:
    'Shorten a long URL using the TinyURL free API (no authentication required). ' +
    'Returns the shortened URL. Note: TinyURL may rate-limit requests.',
  category: 'System',
  schema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'Long URL to shorten' },
    },
    required: ['url'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    context.onProgress(`Shortening URL...`);
    try {
      // Use fetch directly since url_shorten is async and we need an HTTP call
      const response = await fetch(`https://tinyurl.com/api-create.php?url=${encodeURIComponent(input.url)}`);
      const shortened = await response.text();
      return { success: true, output: shortened.trim(), duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const FileHashTool: Tool = {
  name: 'FileSystem.fileHash',
  description:
    'Compute the cryptographic hash of a file. ' +
    'Supports MD5 (128-bit), SHA-1 (160-bit), and SHA-256 (256-bit). ' +
    'Returns hash in the format "<hash>  <filepath>" for easy verification.',
  category: 'FileSystem',
  schema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Absolute path to the file to hash' },
      algorithm: { type: 'string', description: 'Algorithm: md5, sha1, or sha256 (default: sha256)' },
    },
    required: ['path'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    context.onProgress(`Computing ${input.algorithm || 'sha256'} hash of ${input.path}...`);
    try {
      const result = await util.fileHash(input.path, (input.algorithm || 'sha256') as any);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const ReadFileLinesTool: Tool = {
  name: 'FileSystem.readFileLines',
  description:
    'Read a file and return a specific range of lines with line numbers. ' +
    'Much more efficient than reading the whole file for large logs or source code. ' +
    'Lines are 1-indexed in the output.',
  category: 'FileSystem',
  schema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Absolute path to the file' },
      startLine: { type: 'number', description: 'First line number to read (1-indexed)' },
      endLine: { type: 'number', description: 'Last line number to read (inclusive)' },
    },
    required: ['path'],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    context.onProgress(`Reading lines of ${input.path}...`);
    try {
      const result = await util.readFileLines(input.path, input.startLine, input.endLine);
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const JsonSchemaValidateTool: Tool = {
  name: 'Utility.jsonSchemaValidate',
  description:
    'Validate one supplied JSON document against a limited flat, closed object schema: type object, properties, required, additionalProperties false. ' +
    'Fields may use string, literal safe integer, boolean or null types, typed enum, string length or integer min/max. No nested schemas, references, regex, floating point, or remote access. ' +
    'Each input is at most 4 KiB of Unicode JSON. Returns valid and issue codes; malformed/unsupported inputs fail rather than claiming validity. Use nonsecret input.',
  category: 'System',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      schemaStr: { type: 'string', maxLength:MAX_FLAT_JSON_BYTES, description: 'Restricted flat closed-object JSON Schema as JSON text' },
      dataStr: { type: 'string', maxLength:MAX_FLAT_JSON_BYTES, description: 'JSON document as text' },
    },
    required: ['schemaStr', 'dataStr'],
  },
  requiresConfirmation: true,
  isDestructive: false,
  async execute(input: {schemaStr:string;dataStr:string}, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      context.signal.throwIfAborted();
      const result = await util.jsonSchemaValidate(input.dataStr,input.schemaStr);
      context.signal.throwIfAborted();
      return { success: true, output: result, duration_ms: Date.now() - startTime };
    } catch (error) {
      return { success: false, output: null, error: context.signal.aborted?'Tool execution cancelled.':
        error instanceof Error?error.message:'Flat JSON validation failed.', duration_ms: Date.now() - startTime };
    }
  },
};

export const GenerateRandomIntTool: Tool = {
  name: 'Utility.generateRandomInt',
  description:
    'Generate a random integer within a specified inclusive range. ' +
    'For sampling, not security-sensitive randomness.',
  category: 'System',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      min: { type: 'integer', description: 'Minimum value (default: 0)' },
      max: { type: 'integer', description: 'Maximum value (default: 2147483647)' },
    },
    required: [],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const result = await util.generateRandomInt(input.min ?? 0, input.max ?? 2147483647);
      return { success: true, output: String(result), duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};

export const GenerateRandomFloatTool: Tool = {
  name: 'Utility.generateRandomFloat',
  description:
    'Generate a random floating-point number within a specified range. ' +
    'For sampling, not security-sensitive randomness.',
  category: 'System',
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      min: { type: 'number', description: 'Minimum value (default: 0.0)' },
      max: { type: 'number', description: 'Maximum value (default: 1.0)' },
    },
    required: [],
  },
  requiresConfirmation: false,
  isDestructive: false,
  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const startTime = Date.now();
    try {
      const result = await util.generateRandomFloat(input.min ?? 0, input.max ?? 1);
      return { success: true, output: String(result), duration_ms: Date.now() - startTime };
    } catch (e: any) {
      return { success: false, output: null, error: e.message, duration_ms: Date.now() - startTime };
    }
  },
};