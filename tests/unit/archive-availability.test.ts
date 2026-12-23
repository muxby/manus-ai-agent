import { describe, expect, it } from 'vitest';
import { archive } from '../../src/lib/tauri';

describe('archive extraction availability', () => {
  it('does not report success for an unwired operation', async () => {
    await expect(archive.extractZip('example.zip', 'example-output')).rejects.toThrow(/unavailable/i);
  });
});
