export type VoiceRequest = Readonly<{ generation: number; controller: AbortController }>;

// Only one explicit voice service request at a time. Cancelling invalidates
// its result before aborting transport; a late success/finally cannot affect
// a new request. Recording and session transitions share the same epoch.
export class VoiceRequestOwner {
  private epoch = 0;
  private active?: VoiceRequest;

  get generation(): number { return this.epoch; }
  get pending(): boolean { return !!this.active; }

  begin(): VoiceRequest | undefined {
    if (this.active) return;
    return this.active = Object.freeze({ generation: this.epoch, controller: new AbortController() });
  }

  owns(ticket: VoiceRequest): boolean {
    return this.active === ticket && ticket.generation === this.epoch;
  }

  finish(ticket: VoiceRequest): boolean {
    if (!this.owns(ticket)) return false;
    this.active = undefined;
    return true;
  }

  invalidate(): void {
    ++this.epoch;
    const ticket = this.active;
    this.active = undefined;
    ticket?.controller.abort();
  }
}
