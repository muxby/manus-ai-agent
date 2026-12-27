import { useAgentStore } from '../../store/useAgentStore';
import type { ParallelRunOwner } from './parallelTextPairRunner';

const data=(value:unknown,key:PropertyKey):unknown=>{
  if(!value||typeof value!=='object')return undefined;
  const field=Object.getOwnPropertyDescriptor(value,key);
  return field&&Object.hasOwn(field,'value')?field.value:undefined;
};

/** Exact manual line iteration lifetime. Separate from the worker-pair
 * lifetime so no existing Parallel behavior or result handoff is changed. */
export function createLineIterationLifetime(){
  let initial:unknown,id:unknown;
  try{initial=useAgentStore.getState();id=data(initial,'currentSessionId');}catch{/* Invalid scope. */}
  const valid=id===null||(typeof id==='string'&&!!id);
  const sessionId=valid?id as string|null:null;
  const listeners=new Set<()=>void>();
  let live=valid,checking=false,release:(()=>void)|null=null;
  const matches=(state:unknown)=>{
    try{
      if(data(state,'view')!=='workflows'||data(state,'currentSessionId')!==sessionId)return false;
      const sessions=data(state,'sessions');if(!Array.isArray(sessions))return false;
      if(sessionId===null)return true;
      const length=data(sessions,'length');if(typeof length!=='number'||!Number.isSafeInteger(length)||length<0)return false;
      let count=0;
      for(let i=0;i<length;i++){
        const sid=data(data(sessions,String(i)),'id');if(typeof sid!=='string'||!sid)return false;
        if(sid===sessionId)count++;
      }
      return count===1;
    }catch{return false;}
  };
  const retire=()=>{
    if(!live)return;
    live=false;
    const off=release;release=null;off?.();
    document.removeEventListener('visibilitychange',check);window.removeEventListener('pagehide',retire);
    for(const listener of listeners)try{listener();}catch{/* Retire every listener. */}
    listeners.clear();
  };
  const current=()=>{
    if(!live)return false;
    if(checking){retire();return false;}
    checking=true;
    let exact=false;
    try{
      const snapshot=useAgentStore.getState(),visible=!document.hidden,match=matches(snapshot);
      exact=visible&&match&&snapshot===useAgentStore.getState();
    }catch{/* Fail closed. */}
    finally{checking=false;}
    if(!exact&&live)retire();
    return live&&exact;
  };
  const check=()=>{if(!current())retire();};
  if(live&&matches(initial)){
    release=useAgentStore.subscribe((next,previous)=>{
      if(!live)return;
      if(checking){retire();return;}
      checking=true;
      let exact=false;
      try{exact=matches(next)&&matches(previous);}finally{checking=false;}
      if(!exact||!current())retire();
    });
    document.addEventListener('visibilitychange',check);window.addEventListener('pagehide',retire);
    const sameInitial=useAgentStore.getState()===initial;
    if(!sameInitial||!current())retire();
  }else live=false;
  const owner:ParallelRunOwner=Object.freeze({
    current,
    subscribeRetirement(listener:()=>void){
      if(!current()){listener();return ()=>{};}
      listeners.add(listener);
      // Recheck after installation. If a reentrant owner loss occurred,
      // remove or retire this listener before returning its cleanup.
      if(!current()&&listeners.delete(listener))listener();
      return ()=>{listeners.delete(listener);};
    },
  });
  return {owner,dispose:retire};
}
