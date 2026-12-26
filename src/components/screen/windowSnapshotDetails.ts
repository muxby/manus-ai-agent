// Presentation of the already-held local snapshot only. This does not read
// pixels, inspect a window identity or change capture/OCR permissions.
export type WindowSnapshotSource = 'browser-webview' | 'windows-native';

export function describeWindowSnapshot(
  source: WindowSnapshotSource,
  frameWidth: number, frameHeight: number, localWidth: number, localHeight: number,
): string | null {
  const dimensions = [frameWidth, frameHeight, localWidth, localHeight];
  if (!dimensions.every(n => Number.isSafeInteger(n) && n > 0)
      || localWidth > frameWidth || localHeight > frameHeight
      || localWidth > 960 || localHeight > 640) return null;
  const local = localWidth + ' × ' + localHeight + ' px';
  const reduced = frameWidth !== localWidth || frameHeight !== localHeight;
  if (source === 'windows-native') {
    // Native returns an already bounded PNG, not original window dimensions.
    if (reduced) return null;
    return 'Windows native still · bounded local image for text reading: ' + local
      + '. Original window dimensions unavailable; frame coordinates use this image.';
  }
  if (source !== 'browser-webview') return null;
  // Browser/WebView retains the actual video frame size before reducing the
  // local canvas. OCR receives the local canvas only, not the larger frame.
  if (!reduced) {
    return 'Browser/WebView still · captured frame and local text-reading image: ' + local
      + '. Frame coordinates use the captured frame.';
  }
  return 'Browser/WebView still · captured frame: ' + frameWidth + ' × ' + frameHeight + ' px'
    + ' · local text-reading image: ' + local + ' (reduced). Frame coordinates use the captured frame.';
}
