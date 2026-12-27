// Single manual metadata-only manifest read, across Plugin Manager mounts.
// This is not a file grant, plugin loader or agent tool. The host's selected
// File.arrayBuffer need not be abortable; cancellation must not free its slot
// until that exact read has actually settled.
export type PluginManifestReadLease=Readonly<{owner:object;file:File;controller:AbortController}>;
export class PluginManifestReadScope {
  private lease:PluginManifestReadLease|null=null;
  private listeners=new Set<()=>void>();
  busy=()=>this.lease!==null;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return ()=>{this.listeners.delete(listener);};};
  private changed(){
    // A misbehaving UI observer cannot steal or strand the read lease.
    for(const listener of Array.from(this.listeners)){try{listener();}catch{/* isolated observer */}}
  }
  begin(owner:object,file:File):PluginManifestReadLease|undefined{
    if(this.lease)return;
    const lease=Object.freeze({owner,file,controller:new AbortController()});this.lease=lease;this.changed();return lease;
  }
  current(lease:PluginManifestReadLease):boolean{
    if(this.lease!==lease)return false;
    const aborted=lease.controller.signal.aborted;
    return !aborted&&this.lease===lease;
  }
  cancel(lease:PluginManifestReadLease):boolean{
    if(!this.current(lease))return false;
    lease.controller.abort();return true; // remain busy until finish
  }
  finish(lease:PluginManifestReadLease):boolean{
    if(this.lease!==lease)return false;
    this.lease=null;this.changed();return true;
  }
}
export const pluginManifestReads=new PluginManifestReadScope();
