export const MAX_REFERENCE_PNG_BYTES = 3_000_000;
export function boundedReferencePixels(width: number, height: number) {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) &&
    width > 0 && height > 0 && width <= 960 && height <= 640;
}
