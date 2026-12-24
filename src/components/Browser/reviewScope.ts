export type BrowserReviewLocation=Readonly<{currentSessionId:string|null;view:string}>;

// A review belongs to one visible workspace session and one epoch. The
// workspace component itself may remain mounted while hidden by Settings.
// An old picker, decoder or system-browser status can never re-enter a newer
// review, even if the user comes back to the same session.
export class BrowserReviewScope {
  private epoch=0;
  constructor(private readonly sessionId:string|null) {}
  get generation():number{return this.epoch;}
  owns(generation:number,location:BrowserReviewLocation):boolean{
    return generation===this.epoch&&location.view==='workspace'&&location.currentSessionId===this.sessionId;
  }
  invalidate():number{return ++this.epoch;}
}
