// Bounded deterministic utility implementations. Neither a network client nor
// a document renderer: these functions never attach DOM nodes or perform I/O.
export const MAX_LOCAL_TEXT = 8192;
function requireText(value: string): void {
  if (typeof value !== 'string' || value.length > MAX_LOCAL_TEXT * 2 || Array.from(value).length > MAX_LOCAL_TEXT)
    throw Error('Expected text of at most 8,192 Unicode code points.');
}

export function validateJsonText(text: string) {
  requireText(text);
  let value: unknown;
  try { value = JSON.parse(text); } catch { return { valid: false, error: 'Invalid JSON syntax.' }; }
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  // Count distinct parsed object keys at every depth; array indices are not keys.
  // Scalars have depth 0. Each object or array adds one container level.
  let keys = 0, depth = 0;
  const pending: Array<{value: unknown, parentDepth: number}> = [{value,parentDepth:0}];
  while (pending.length) {
    const item = pending.pop()!;
    if (item.value === null || typeof item.value !== 'object') continue;
    const childDepth = item.parentDepth + 1;
    depth = Math.max(depth, childDepth);
    if (!Array.isArray(item.value)) keys += Object.keys(item.value).length;
    for (const child of Object.values(item.value)) pending.push({value:child,parentDepth:childDepth});
  }
  return {valid:true,type,keys,depth};
}

export function truncateText(text: string, maxLength: number, suffix = '...'): string {
  requireText(text);
  requireText(suffix);
  if (!Number.isSafeInteger(maxLength) || maxLength < 0) throw Error('Maximum length must be a nonnegative safe integer.');
  const input = Array.from(text);
  if (input.length <= maxLength) return text;
  const ending = Array.from(suffix).slice(0,maxLength);
  return input.slice(0,maxLength-ending.length).join('') + ending.join('');
}

export function parseWebUrl(value: string) {
  const invalid = () => Error('Expected an absolute HTTP(S) URL without credentials or whitespace.');
  requireText(value);
  // No invented base, implicit scheme or browser slash/control normalization.
  if (!/^https?:\/\/[^/]/i.test(value) || /[\s\x00-\x1f\x7f\\]/u.test(value)) throw invalid();
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw invalid(); }
  const authority = value.slice(value.indexOf('://')+3).split(/[/?#]/,1)[0];
  if (!parsed.hostname || parsed.username || parsed.password || authority.includes('@') ||
      (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) throw invalid();
  return {
    protocol: parsed.protocol, host: parsed.host, hostname: parsed.hostname, port: parsed.port,
    pathname: parsed.pathname, search: parsed.search, hash: parsed.hash,
    // An array, not a dictionary: preserve repeated keys, order and empty values.
    queryParameters: Array.from(parsed.searchParams.entries()),
  };
}

const tags = new Set(('html body main section article aside nav header footer div p span h1 h2 h3 h4 h5 h6 ul ol li a b strong i em code pre blockquote dl dt dd table thead tbody tfoot tr th td caption figure figcaption small mark s u del ins sub sup br hr img wbr script style').split(' '));
const blocks = new Set(('html body main section article aside div p h1 h2 h3 h4 h5 h6 ul ol li pre blockquote dl dt dd table thead tbody tfoot tr th td caption figure figcaption br hr').split(' '));
const voids = new Set(['br','hr','img','wbr']);
const hidden = new Set(['nav','header','footer']);
const entities = {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};
const invalidMarkup = () => Error('Unsupported or malformed HTML fragment. Use balanced, supported text tags and complete attributes.');

// Attachment transfer promises an exact readable preview. Unlike the generic
// lexical utility, refuse invisible formatting controls and invalid numeric
// text references, including decoded controls that whitespace folding could hide.
const unsafeAttachmentMarkupText = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028\u2029\p{Cf}\p{Cs}]/u;
function requireSafeAttachmentMarkupText(text: string): void {
  if (unsafeAttachmentMarkupText.test(text)) throw invalidMarkup();
}
function decodeTextEntities(text: string, strictAttachmentText: boolean) {
  if (strictAttachmentText) {
    const numeric = /&#(?:x[0-9a-f]{1,6}|[0-9]{1,7});/iy;
    let i = text.indexOf('&#');
    while (i !== -1) {
      numeric.lastIndex = i;
      if (!numeric.exec(text)) throw invalidMarkup();
      i = text.indexOf('&#', numeric.lastIndex);
    }
  }
  const decoded = text.replace(/&(?:#x([0-9a-f]{1,6})|#([0-9]{1,7})|([a-z]+));/gi, (match,hex,dec,name) => {
    if (name) return Object.hasOwn(entities,name) ? entities[name] : match;
    const cp = Number.parseInt(hex ?? dec, hex ? 16 : 10);
    const invalidScalar = cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff);
    if (invalidScalar && strictAttachmentText) throw invalidMarkup();
    return invalidScalar ? '\uFFFD' : String.fromCodePoint(cp);
  });
  // Validate before normalizing whitespace: e.g. &#11; or &#xFEFF;
  // must not turn into an innocuous-looking space in an approved preview.
  if (strictAttachmentText) requireSafeAttachmentMarkupText(decoded);
  return decoded;
}

// A deliberately small balanced-fragment grammar, not a complete browser HTML
// parser. It doesn't render CSS, sanitize HTML or infer omitted closing tags.
// Unknown elements / malformed markup fail instead of returning pretend text.
export function extractMarkupText(source: string, options: { strictAttachmentText?: boolean } = {}): string {
  requireText(source);
  const strictAttachmentText = options.strictAttachmentText === true;
  if (strictAttachmentText) requireSafeAttachmentMarkupText(source);
  const output: string[] = [], stack: string[] = [];
  let i = 0, suppressed = 0;
  const token = /<\/?([a-z][a-z0-9]*)/iy;
  const close = /\s*>/y;
  const openEnd = /\s*(\/?)>/y;
  // Lex attributes individually (including > inside quotes). Discard all
  // values; a src or href is never interpreted or followed.
  const attr = /\s+[^\s"'<>/=\x60]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>\x60=]+))?/y;
  while (i < source.length) {
    if (source[i] !== '<') {
      const next = source.indexOf('<',i), end = next < 0 ? source.length : next;
      if (!suppressed) output.push(decodeTextEntities(source.slice(i,end), strictAttachmentText));
      i = end;
      continue;
    }
    if (source.startsWith('<!--',i)) {
      const end = source.indexOf('-->',i+4);
      if (end < 0) throw invalidMarkup();
      i = end + 3;
      continue;
    }
    token.lastIndex = i;
    const match = token.exec(source);
    if (!match) throw invalidMarkup();
    const tag = match[1].toLowerCase(), closing = source[i+1] === '/';
    if (!tags.has(tag)) throw invalidMarkup();
    i = token.lastIndex;
    if (closing) {
      close.lastIndex = i;
      if (!close.exec(source) || stack.pop() !== tag) throw invalidMarkup();
      i = close.lastIndex;
      if (hidden.has(tag)) suppressed--;
      if (!suppressed && (blocks.has(tag) || hidden.has(tag))) output.push(' ');
      continue;
    }

    while (true) {
      openEnd.lastIndex = i;
      const end = openEnd.exec(source);
      if (end) {
        i = openEnd.lastIndex;
        if (end[1] && !voids.has(tag)) throw invalidMarkup();
        break;
      }
      attr.lastIndex = i;
      if (!attr.exec(source)) throw invalidMarkup();
      i = attr.lastIndex;
    }
    if (tag === 'script' || tag === 'style') {
      const rawEnd = new RegExp('</'+tag+'\\s*>','ig');
      rawEnd.lastIndex = i;
      if (!rawEnd.exec(source)) throw invalidMarkup();
      i = rawEnd.lastIndex;
      if (!suppressed) output.push(' ');
      continue;
    }
    if (!suppressed && (blocks.has(tag) || hidden.has(tag))) output.push(' ');
    if (!voids.has(tag)) {
      stack.push(tag);
      if (hidden.has(tag)) suppressed++;
    }
  }
  if (stack.length || suppressed) throw invalidMarkup();
  return output.join('').replace(/\s+/gu,' ').trim();
}
