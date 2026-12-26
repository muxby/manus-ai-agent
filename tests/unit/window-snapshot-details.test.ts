import { describe, expect, it } from 'vitest';
import { describeWindowSnapshot } from '../../src/components/screen/windowSnapshotDetails';

describe('existing local snapshot dimensions and coordinate basis', () => {
  it('describes unscaled and reduced browser/WebView images without implying desktop coordinates', () => {
    expect(describeWindowSnapshot('browser-webview', 320, 180, 320, 180)).toBe(
      'Browser/WebView still · captured frame and local text-reading image: 320 × 180 px. Frame coordinates use the captured frame.',
    );
    expect(describeWindowSnapshot('browser-webview', 1440, 900, 960, 600)).toBe(
      'Browser/WebView still · captured frame: 1440 × 900 px · local text-reading image: 960 × 600 px (reduced). Frame coordinates use the captured frame.',
    );
    expect(describeWindowSnapshot('browser-webview', 1080, 1920, 360, 640)).toContain('local text-reading image: 360 × 640 px (reduced)');
  });

  it('does not claim the original window dimensions for a native bounded PNG', () => {
    expect(describeWindowSnapshot('windows-native', 960, 540, 960, 540)).toBe(
      'Windows native still · bounded local image for text reading: 960 × 540 px. Original window dimensions unavailable; frame coordinates use this image.',
    );
    expect(describeWindowSnapshot('windows-native', 1440, 900, 960, 600)).toBeNull();
  });

  it('omits contradictory or unavailable dimensions without changing the snapshot', () => {
    for (const dimensions of [[0, 180, 0, 180], [320, 180, 321, 180], [320, 180, 320, 181],
      [960, 641, 960, 641], [961, 640, 961, 640], [Infinity, 180, 320, 180],
      [320, 180, 319.5, 180], [320, 180, 320, -1]]) {
      const [w, h, lw, lh] = dimensions;
      expect(describeWindowSnapshot('browser-webview', w, h, lw, lh)).toBeNull();
      expect(describeWindowSnapshot('windows-native', w, h, lw, lh)).toBeNull();
    }
  });
});
