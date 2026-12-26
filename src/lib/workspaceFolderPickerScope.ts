import type { ComposerDraftScope } from './composerDrafts';

export type FolderPickerLocation=Readonly<{
  owner: string|null;
  view: string;
  scope: ComposerDraftScope|undefined;
}>;
export function folderPickerOwnerCurrent(scope:ComposerDraftScope|undefined,live:FolderPickerLocation):boolean {
  return !!scope&&scope.owner!==undefined&&scope===live.scope&&scope.owner===live.owner&&live.view==='workspace';
}
export function sameDisplayedFolderGrant(displayed:object|undefined,live:object|undefined):boolean {
  return displayed!==undefined&&displayed===live;
}
export type FolderPickerReceipt<T> = Readonly<{
  input:T;
  scope:ComposerDraftScope;
  generation:number;
  locationGeneration:number;
}>;

// A fresh mounted directory input and one explicit launch own one result.
// Grant invalidation retires pending results, while location invalidation
// also prevents a consumed result from updating a different visible session.
export class WorkspaceFolderPickerScope<T extends {isConnected:boolean}> {
  private epoch=0;
  private locationEpoch=0;
  private pending:FolderPickerReceipt<T>|undefined;
  private consumed:FolderPickerReceipt<T>|undefined;
  private launched=-1;
  get generation(){return this.epoch;}
  get locationGeneration(){return this.locationEpoch;}
  invalidate(locationChanged=false):number {
    this.pending=undefined;this.consumed=undefined;
    if(locationChanged)++this.locationEpoch;
    return ++this.epoch;
  }
  begin(generation:number,input:T,mounted:T|null,scope:ComposerDraftScope,live:FolderPickerLocation):boolean {
    if(this.launched===generation||generation!==this.epoch||input!==mounted||!input.isConnected||!folderPickerOwnerCurrent(scope,live))return false;
    this.launched=generation;
    this.pending=Object.freeze({input,scope,generation,locationGeneration:this.locationEpoch});
    return true;
  }
  locationCurrent(scope:ComposerDraftScope|undefined,locationGeneration:number,live:FolderPickerLocation):boolean {
    return locationGeneration===this.locationEpoch&&folderPickerOwnerCurrent(scope,live);
  }
  beforeCommit(receipt:FolderPickerReceipt<T>,mounted:T|null,live:FolderPickerLocation):boolean {
    return (receipt===this.pending||receipt===this.consumed)&&receipt.generation===this.epoch&&receipt.input===mounted&&receipt.input.isConnected
      &&this.locationCurrent(receipt.scope,receipt.locationGeneration,live);
  }
  consume(input:T,mounted:T|null,live:FolderPickerLocation):FolderPickerReceipt<T>|undefined {
    const receipt=this.pending;
    if(!receipt||receipt.input!==input||!this.beforeCommit(receipt,mounted,live))return;
    this.pending=undefined;this.consumed=receipt;
    return receipt;
  }
}
