import { useAgentStore } from '../../store/useAgentStore';
import { MAX_PARALLEL_INPUT, MAX_WORKFLOW_INPUT } from '../../lib/workflowPureText';

/** The next run is still the visible editor's ordinary temporary textarea.
 * CR/CRLF cannot round-trip there; do not silently normalize the prior result. */
export function workflowResultReuseProblem(value:unknown,parallel:boolean):string|null{
  if(typeof value!=='string'||!value.trim())return 'Only non-blank final text can become next input.';
  if(value.includes('\r'))return 'This result contains carriage returns that the input field cannot preserve exactly.';
  const max=parallel?MAX_PARALLEL_INPUT:MAX_WORKFLOW_INPUT;
  if(value.length>max)return 'The final text exceeds the current workflow input limit of '+max.toLocaleString('en-US')+' characters.';
  return null;
}

export type WorkflowResultReuseOwner=Readonly<{
  sessionId:string|null;
  current:()=>boolean;
  dispose:()=>void;
}>;

/** A completed result may be reused only by the exact view and selected
 * session which began the run. A synchronous A-B-A change retires this
 * one-shot editor lifetime even if React never commits the intermediate view.
 * No task, stored data, permission or provider is accessed here. */
const dataField=(record:unknown,key:PropertyKey):unknown=>{
  if(!record||typeof record!=='object')return undefined;
  const field=Object.getOwnPropertyDescriptor(record,key);
  return field&&Object.hasOwn(field,'value')?field.value:undefined;
};

export function createWorkflowResultReuseOwner(onRetired:()=>void):WorkflowResultReuseOwner{
  let initial:unknown,id:unknown;
  try{initial=useAgentStore.getState();id=dataField(initial,'currentSessionId');}catch{/* No owner without an exact state. */}
  const validId=id===null||(typeof id==='string'&&!!id);
  const sessionId=validId?id as string|null:null;
  let live=validId,armed=false,checking=false,unsubscribe:(()=>void)|null=null;
  const matches=(state:unknown)=>{
    try{
      if(dataField(state,'view')!=='workflows'||dataField(state,'currentSessionId')!==sessionId)return false;
      const sessions=dataField(state,'sessions');
      if(!Array.isArray(sessions))return false;
      if(sessionId===null)return true;
      const length=dataField(sessions,'length');
      if(typeof length!=='number'||!Number.isSafeInteger(length)||length<0)return false;
      let count=0;
      for(let i=0;i<length;i++){
        const row=dataField(sessions,String(i)),rowId=dataField(row,'id');
        if(typeof rowId!=='string'||!rowId)return false;
        if(rowId===sessionId)count++;
      }
      return count===1;
    }catch{return false;}
  };
  const current=()=>{
    if(!live)return false;
    if(checking){retire();return false;}
    checking=true;
    let exact=false;
    try{
      const snapshot=useAgentStore.getState();
      const visible=!document.hidden,matching=matches(snapshot);
      const latest=useAgentStore.getState();
      // The reads above can be reentrant in a synthetic or instrumented
      // host. Retirement is permanent, and a stale state cannot authorize.
      exact=visible&&matching&&snapshot===latest;
    }catch{/* Fail closed. */}
    finally{checking=false;}
    if(!exact&&live)retire();
    return live&&exact;
  };
  const dispose=()=>{
    if(!live)return;
    live=false;
    const release=unsubscribe;unsubscribe=null;release?.();
    document.removeEventListener('visibilitychange',check);
    window.removeEventListener('pagehide',retire);
  };
  const retire=()=>{
    if(!live)return;
    dispose();
    if(armed)try{onRetired();}catch{/* The exact owner is already retired. */}
  };
  const check=()=>{if(!current())retire();};
  if(live&&matches(initial)){
    // Inspect both delivered transition states, not only getState(). An
    // earlier subscriber can already have returned B to A by the time this
    // observer receives the outer B event.
    unsubscribe=useAgentStore.subscribe((next,previous)=>{
      if(!live)return;
      if(checking){retire();return;}
      checking=true;
      let exact=false;
      try{exact=matches(next)&&matches(previous);}finally{checking=false;}
      if(!exact||!current())retire();
    });
    document.addEventListener('visibilitychange',check);
    window.addEventListener('pagehide',retire);
    // A transition between acquisition and subscription also fails closed.
    const sameInitial=useAgentStore.getState()===initial;
    if(!sameInitial||!current())dispose();
    armed=live;
  }else live=false;
  return Object.freeze({sessionId,current,dispose});
}
