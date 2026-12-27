import { runParallelPureText } from '../../lib/workflowPureText';
import { readParallelPrepare,readParallelStart,sameParallelIdentity,type ParallelPrepare } from './parallelTextProtocol';

const scope=self as unknown as {
  postMessage(value:unknown):void;
  addEventListener(event:'message',handler:(message:MessageEvent<unknown>)=>void):void;
  close():void;
};
let prepared:ParallelPrepare|undefined;
let finished=false;
function fail(){
  finished=true;
  prepared=undefined;
  scope.postMessage({kind:'error'});
  scope.close();
}
scope.addEventListener('message',({data})=>{
  if(finished)return;
  try{
    if(!prepared){
      const request=readParallelPrepare(data);
      if(!request){fail();return;}
      prepared=request;
      const {token,branch,operation}=request;
      // Preparation only. Neither transform runs before its owning parent
      // has received both READY responses and dispatched the joint start.
      scope.postMessage({kind:'ready',token,branch,operation});
      return;
    }
    const start=readParallelStart(data);
    if(!start||!sameParallelIdentity(start,prepared)){fail();return;}
    finished=true;
    const {token,branch,operation,text}=prepared;
    prepared=undefined;
    const output=runParallelPureText(operation,text);
    if(output.length>text.length){fail();return;}
    scope.postMessage({kind:'result',token,branch,operation,output});
    scope.close();
  }catch{fail();}
});
