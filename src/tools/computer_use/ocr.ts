export interface UIElement {
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
}

export class OCRTool {
  /** Reject until real screenshot analysis is implemented. */
  static async identifyElements(_screenshotBase64: string): Promise<UIElement[]> {
    throw new Error('Screen recognition is not available.');
  }
}
