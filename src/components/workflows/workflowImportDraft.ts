// The import editor keeps its text separate from a selected file's pending
// read. No File, parsed graph, permission, persistence or IO lives here.
export type ImportFileRefusal = 'oversized' | 'unreadable' | 'cancelled';
export type WorkflowImportSnapshot = Readonly<{ raw: string } & (
  { phase: 'idle' | 'reading'; refusal?: never } |
  { phase: 'refused'; refusal: ImportFileRefusal }
)>;

export class WorkflowImportDraft {
  private current: WorkflowImportSnapshot = Object.freeze({ raw:'',phase:'idle' });
  private pending: object | undefined;

  snapshot(): WorkflowImportSnapshot { return this.current; }

  beginRead(): object {
    const lease=Object.freeze({});
    this.pending=lease;
    this.current=Object.freeze({raw:this.current.raw,phase:'reading'});
    return lease;
  }

  readCurrent(lease:object): boolean {
    return this.pending===lease && this.current.phase==='reading';
  }

  finishRead(lease:object,raw:string): boolean {
    if(!this.readCurrent(lease))return false;
    this.pending=undefined;
    this.current=Object.freeze({raw,phase:'idle'});
    return true;
  }

  refuseRead(lease:object,refusal:ImportFileRefusal): boolean {
    if(!this.readCurrent(lease))return false;
    this.pending=undefined;
    this.current=Object.freeze({raw:this.current.raw,phase:'refused',refusal});
    return true;
  }

  // An empty picker event or leaving the tab retires an old read, if any.
  // It cannot erase the draft or clear an existing refusal.
  cancelPending(): boolean {
    return !!this.pending && this.refuseRead(this.pending,'cancelled');
  }

  edit(raw:string,valid:boolean): boolean {
    if(raw===this.current.raw)return false;
    const previous=this.current;
    this.pending=undefined;
    this.current=valid || previous.phase==='idle'
      ? Object.freeze({raw,phase:'idle'})
      : Object.freeze({raw,phase:'refused',refusal:previous.phase==='refused'?previous.refusal:'cancelled'});
    return true;
  }

  // Keeping the current text is explicit acknowledgment, never a replacement
  // or a claim that its JSON is valid. The editor still uses its strict parser.
  keep(): boolean {
    if(this.current.phase!=='refused')return false;
    this.current=Object.freeze({raw:this.current.raw,phase:'idle'});
    return true;
  }

  canReplace(snapshot:WorkflowImportSnapshot): boolean {
    return this.current===snapshot && this.current.phase==='idle' && this.pending===undefined;
  }
}
