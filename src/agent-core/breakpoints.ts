


export enum BreakpointType {
  CONFIRM_DESTRUCTIVE = 'CONFIRM_DESTRUCTIVE',
  CONFIRM_EXPENSIVE = 'CONFIRM_EXPENSIVE',
  CONFIRM_IRREVERSIBLE = 'CONFIRM_IRREVERSIBLE'
}

export interface BreakpointRequest {
  id: string;
  type: BreakpointType;
  actionDescription: string;
  context: unknown;
}

export class BreakpointManager {
  private activeRequest: BreakpointRequest | null = null;
  private resolveCallback: ((approved: boolean) => void) | null = null;
  private onBreakpointHit?: (req: BreakpointRequest) => void;

  constructor(onBreakpointHit?: (req: BreakpointRequest) => void) {
    this.onBreakpointHit = onBreakpointHit;
  }

  async checkBreakpoint(type: BreakpointType, actionDescription: string, context: unknown): Promise<boolean> {
    if (this.activeRequest) {
      throw new Error('Cannot trigger a breakpoint while another is active');
    }

    const id = Date.now().toString(36) + Math.random().toString(36).substring(2);
    this.activeRequest = { id, type, actionDescription, context };

    if (this.onBreakpointHit) {
      this.onBreakpointHit(this.activeRequest);
    }

    return new Promise((resolve) => {
      // 30 second auto-deny timer
      let timeoutId = setTimeout(() => {
        if (this.activeRequest?.id === id) {
          this.resolve(false);
        }
      }, 30000);

      this.resolveCallback = (approved: boolean) => {
        clearTimeout(timeoutId);
        resolve(approved);
      };
    });
  }

  resolve(approved: boolean): void {
    if (this.resolveCallback && this.activeRequest) {
      this.resolveCallback(approved);
      this.resolveCallback = null;
      this.activeRequest = null;
    }
  }

  getActiveRequest(): BreakpointRequest | null {
    return this.activeRequest;
  }
}

