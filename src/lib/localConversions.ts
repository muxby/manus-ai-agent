// Pure local conversions used by the browser and the desktop WebView alike.
export const MAX_BASE64_TEXT_BYTES = 6144;
export const MAX_BASE64_CHARS = 8192;
export const MAX_INTEGER_CHARS = 8192;
export const MAX_COLOR_CHARS = 128;

export function encodeBase64Text(text: string, urlSafe = false): string {
  // TextEncoder silently replaces lone surrogates. Reject instead of outputting
  // an encoding for a different string than the caller approved.
  if (typeof text !== 'string' || text.length > MAX_BASE64_TEXT_BYTES ||
      /[\uD800-\uDFFF]/u.test(text)) throw Error('Expected valid Unicode text of at most 6,144 UTF-8 bytes.');
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > MAX_BASE64_TEXT_BYTES) throw Error('UTF-8 text exceeds 6,144 bytes.');
  const canonical = btoa(String.fromCharCode(...bytes));
  return urlSafe ? canonical.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : canonical;
}

export function decodeBase64Text(input: string): string {
  const invalid = () => Error('Expected canonical standard or URL-safe Base64, with optional padding and no whitespace.');
  if (typeof input !== 'string' || input.length > MAX_BASE64_CHARS ||
      /[^A-Za-z0-9+/_=\-]/u.test(input) || (/[+/]/.test(input) && /[-_]/.test(input))) throw invalid();
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  let binary: string;
  try { binary = atob(normalized); } catch { throw invalid(); }
  // atob alone permits nonzero padding bits and other noncanonical encodings.
  const encoded = btoa(binary);
  if (normalized !== encoded && normalized !== encoded.replace(/=+$/, '')) throw invalid();
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
      .decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
  } catch { throw Error('Decoded data is not valid UTF-8 text.'); }
}

const prefixes: Record<number, string> = { 2: '0b', 8: '0o', 10: '', 16: '0x' };
const digits: Record<number, RegExp> = { 2: /^[01]+$/, 8: /^[0-7]+$/, 10: /^\d+$/, 16: /^[a-f\d]+$/i };
export function convertIntegerBase(input: string, fromBase?: number, toBase = 16): string {
  if (typeof input !== 'string' || input.length > MAX_INTEGER_CHARS) throw Error('Expected a bounded integer string.');
  const s = input.trim().toLowerCase();
  const unsigned = /^[+-]/.test(s) ? s.slice(1) : s;
  const source = fromBase ?? ({ '0b': 2, '0o': 8, '0x': 16 }[unsigned.slice(0, 2)] ?? 10);
  if (typeof source !== 'number' || typeof toBase !== 'number' || !Object.hasOwn(prefixes, source) || !Object.hasOwn(prefixes, toBase))
    throw Error('Choose one of bases 2, 8, 10 or 16.');
  // A leading prefix is optional for the explicitly selected radix; e.g. "0bee"
  // is a valid unprefixed hex number when fromBase=16.
  const raw = prefixes[source] && unsigned.startsWith(prefixes[source]) ? unsigned.slice(2) : unsigned;
  if (!digits[source].test(raw)) throw Error('The input contains missing or invalid digits for the selected base.');
  const magnitude = BigInt(prefixes[source] + raw);
  return (s[0] === '-' && magnitude !== 0n ? '-' : '') + prefixes[toBase] + magnitude.toString(toBase);
}

type Channels = [number,number,number];
const formats = ['hex','rgb','hsl','hsv'];
const invalidColor = () => Error('Use #RRGGBB, rgb(0–255, …), hsl(0–360, 0–100%, 0–100%), or hsv(0–360, 0–100%, 0–100%). Alpha is not supported.');

function parseColor(input: string): Channels {
  if (typeof input !== 'string' || input.length > MAX_COLOR_CHARS) throw invalidColor();
  const color = input.trim().toLowerCase();
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(color);
  if (hex) return hex.slice(1).map(h => parseInt(h,16) / 255) as Channels;
  const fn = /^(rgb|hsl|hsv)\(([^()]*)\)$/.exec(color);
  if (!fn) throw invalidColor();
  const parts = fn[2].split(',').map(p => p.trim());
  if (parts.length !== 3) throw invalidColor();
  if (fn[1] === 'rgb') {
    if (parts.some(p => !/^\d{1,3}$/.test(p) || Number(p) > 255)) throw invalidColor();
    return parts.map(p => Number(p) / 255) as Channels;
  }
  const val = (p: string, percentage: boolean, maximum: number) => {
    if (percentage) { if (!p.endsWith('%')) throw invalidColor(); p = p.slice(0, -1); }
    if (!/^\d+(?:\.\d+)?$/.test(p) || Number(p) > maximum) throw invalidColor();
    return Number(p);
  };
  const hue = (val(parts[0],false,360) % 360) / 60;
  const sat = val(parts[1],true,100) / 100, level = val(parts[2],true,100) / 100;
  const hsl = fn[1] === 'hsl';
  const c = hsl ? (1 - Math.abs(2 * level - 1)) * sat : level * sat;
  const m = hsl ? level - c / 2 : level - c;
  const x = c * (1 - Math.abs(hue % 2 - 1));
  const sectors: Channels[] = [[c,x,0],[x,c,0],[0,c,x],[0,x,c],[x,0,c],[c,0,x]];
  return sectors[Math.floor(hue)].map(v => Math.min(1, Math.max(0, v + m))) as Channels;
}

export function convertColor(input: string, target: string): string {
  if (!formats.includes(target)) throw Error('Choose hex, rgb, hsl or hsv as the output format.');
  const [r,g,b] = parseColor(input);
  const channels = [r,g,b].map(v => Math.round(v*255));
  if (target === 'hex') return '#' + channels.map(v => v.toString(16).padStart(2,'0')).join('');
  if (target === 'rgb') return 'rgb(' + channels.join(', ') + ')';
  const hi = Math.max(r,g,b), lo = Math.min(r,g,b), d = hi - lo;
  const hue = !d ? 0 : 60 * (hi === r ? ((g-b)/d + 6) % 6 : hi === g ? (b-r)/d + 2 : (r-g)/d + 4);
  const light = (hi + lo)/2;
  const sat = !d ? 0 : target === 'hsv' ? d/hi : d/(light <= .5 ? hi + lo : (1 - hi) + (1 - lo));
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return target + '(' + (round(hue) % 360) + ', ' + round(Math.min(1, sat)*100) + '%, ' + round((target === 'hsl' ? light : hi)*100) + '%)';
}
