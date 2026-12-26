import { describe, expect, it } from 'vitest';
import { workflowPasteExceedsLimit } from '../../src/components/workflows/workflowPasteGuard';

const exceeds = (length: number, start: number, end: number, text: string) =>
  workflowPasteExceedsLimit(length, start, end, text, 8192);

describe('workflow explicit text paste preflight', () => {
  it('accepts the exact limit and refuses the next code unit without truncation', () => {
    expect(exceeds(0, 0, 0, 'x'.repeat(8192))).toBe(false);
    expect(exceeds(0, 0, 0, 'x'.repeat(8193))).toBe(true);
    expect(exceeds(8192, 8192, 8192, '')).toBe(false);
    expect(exceeds(8192, 8192, 8192, 'x')).toBe(true);
  });
  it('subtracts exactly the replaced selection, including full replace', () => {
    expect(exceeds(8192, 50, 54, 'four')).toBe(false);
    expect(exceeds(8192, 50, 54, 'fives')).toBe(true);
    expect(exceeds(8192, 0, 8192, 'x'.repeat(8192))).toBe(false);
    expect(exceeds(7, 0, 3, 'x'.repeat(8189))).toBe(true);
  });
  it('counts UTF-16 units, not code points, and textarea line normalization', () => {
    expect(exceeds(8190, 8190, 8190, '😀')).toBe(false);
    expect(exceeds(8191, 8191, 8191, '😀')).toBe(true);
    expect(exceeds(8191, 8191, 8191, '\r\n')).toBe(false);
    expect(exceeds(8190, 8190, 8190, '\r\n\r')).toBe(false);
    expect(exceeds(8190, 8190, 8190, '\r\n\r\n\n')).toBe(true);
    expect(exceeds(8190, 8190, 8190, 'a\u0301')).toBe(false);
    expect(exceeds(8191, 8191, 8191, 'a\u0301')).toBe(true);
  });
  it('refuses invalid selection geometry and an already excessive retained prefix', () => {
    expect(exceeds(3, 0, 4, 'x')).toBe(true);
    expect(exceeds(3, 2, 1, 'x')).toBe(true);
    expect(exceeds(8193, 8193, 8193, '')).toBe(true);
  });
});
