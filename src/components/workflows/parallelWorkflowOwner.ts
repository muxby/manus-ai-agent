import { useAgentStore } from '../../store/useAgentStore';
import type { ParallelRunOwner } from './parallelTextPairRunner';

// The editor owns the lifetime synchronously, through final publication.
// An intervening view/visibility loss retires it even if the view returns
// before React can unmount. It never reads session data or grants access.
export function createParallelWorkflowLifetime(){
  let live=true,disposed=false;
  const listeners=new Set<()=>void>();
  const current=()=>live&&!disposed&&useAgentStore.getState().view==='workflows'&&!document.hidden;
  const retire=()=>{
    if(!live)return;
    live=false;
    for(const listener of listeners){try{listener();}catch{/* Retire every owner. */}}
    listeners.clear();
  };
  const check=()=>{if(!current())retire();};
  const unsubscribe=useAgentStore.subscribe(check);
  document.addEventListener('visibilitychange',check);
  window.addEventListener('pagehide',retire);
  const owner:ParallelRunOwner=Object.freeze({
    current,
    subscribeRetirement(retired:()=>void){
      if(!current()){retired();return ()=>{};}
      listeners.add(retired);
      return ()=>{listeners.delete(retired);};
    },
  });
  check();
  return {owner,dispose(){
    if(disposed)return;
    retire();disposed=true;unsubscribe();
    document.removeEventListener('visibilitychange',check);
    window.removeEventListener('pagehide',retire);
  }};
}
