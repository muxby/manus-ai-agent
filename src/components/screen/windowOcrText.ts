// Local display result only. Keep the existing bounded text budget and say
// when that budget shortened the recognition. Never use this as agent input.
export const WINDOW_OCR_TEXT_LIMIT = 6000;
export type WindowOcrText = Readonly<{ text: string; truncated: boolean }>;

export function boundWindowOcrText(value: string): WindowOcrText {
  const text = value.trim();
  if (text.length <= WINDOW_OCR_TEXT_LIMIT) return { text, truncated: false };
  let end = WINDOW_OCR_TEXT_LIMIT;
  // Do not display a cut UTF-16 surrogate as a broken character. The output
  // may therefore have one fewer code unit than the fixed maximum.
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end--;
  return { text: text.slice(0, end), truncated: true };
}

// The isolated worker's structured message is exact and bounded. An
// unexpected shape is a recognition failure, not a reason to display raw data.
export function readWindowOcrText(value: unknown): WindowOcrText | null {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return null;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== 2 || !keys.includes('text') || !keys.includes('truncated')) return null;
  const t = Object.getOwnPropertyDescriptor(value, 'text');
  const flag = Object.getOwnPropertyDescriptor(value, 'truncated');
  if (!t || !flag || !('value' in t) || !('value' in flag)) return null;
  const { value: text } = t, { value: truncated } = flag;
  if (typeof text !== 'string' || typeof truncated !== 'boolean' || text.length > WINDOW_OCR_TEXT_LIMIT) return null;
  if (truncated) {
    const last = text.charCodeAt(text.length - 1);
    if (text.length < WINDOW_OCR_TEXT_LIMIT - 1 || (last >= 0xd800 && last <= 0xdbff)) return null;
  }
  return { text, truncated };
}
