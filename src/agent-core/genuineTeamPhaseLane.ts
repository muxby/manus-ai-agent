// Held, per-team scheduling only. A seat serializes one local phase; it is
// NOT a generation ticket, native dispatch/termination proof, permission,
// tool result, or a global provider lock. At most two fixed children exist.
type Release=()=>void;
type Waiter=Readonly<{start:()=>void;cancel:()=>void}>;
export function createHeldPhaseLane(){
  let occupied:object|null=null,queued:Waiter|null=null;
  function enter(root:AbortSignal,child:AbortSignal,until:number,current:()=>boolean,onExpiry:()=>void):Promise<Release|null>{
    return new Promise(resolve=>{
      let done=false,timer:ReturnType<typeof setTimeout>|undefined;
      const valid=()=>{try{return !root.aborted&&!child.aborted&&performance.now()<until&&current()===true&&!root.aborted&&!child.aborted&&performance.now()<until;}catch{return false;}};
      const remove=()=>{clearTimeout(timer);root.removeEventListener('abort',cancel);child.removeEventListener('abort',cancel);if(queued===waiter)queued=null;};
      const cancel=()=>{if(done)return;done=true;remove();resolve(null);};
      const expire=()=>{if(done)return;cancel();onExpiry();};
      const start=()=>{
        if(done)return;
        if(performance.now()>=until){expire();return;}
        if(occupied){cancel();return;}
        // Reserve only this internal scheduling seat before any callback.
        // Reentry cannot admit a second holder; failure never issues a lease.
        const seat=Object.freeze({});occupied=seat;
        const release=()=>{if(occupied!==seat)return;occupied=null;const next=queued;queued=null;next?.start();};
        if(!valid()||done){cancel();release();return;}
        done=true;remove();resolve(release);
      };
      const waiter=Object.freeze({start,cancel});
      if(!Number.isFinite(until)||root.aborted||child.aborted){cancel();return;}
      if(performance.now()>=until){expire();return;}
      if(!occupied){start();return;}
      if(queued){cancel();return;} // no unbounded queue
      queued=waiter;root.addEventListener('abort',cancel,{once:true});child.addEventListener('abort',cancel,{once:true});
      timer=setTimeout(expire,Math.max(0,until-performance.now()));
      if(!valid())cancel();
    });
  }
  return Object.freeze({enter,occupied:()=>occupied!==null});
}
