// Renderer preview only. This module has no transport, execution adapter or
// means of admitting a native pair. A positive plan gesture ends the private
// local ledger before the first member can even enter a proposal callback.
import {createHeldTwoWordCountRun} from './genuineTeamRuntime';
type Scope=Omit<Parameters<typeof createHeldTwoWordCountRun>[0],'ask'|'executeUtility'>;
export function createHeldPairReviewLedger(scope:Scope,literals:readonly [string,string]){
  const {sessionId,runId,endpoint,signal,pins,current,subscribeRetire,reviewPlan,reviewJoin}=scope;
  let accepted=false;
  const unavailable=async():Promise<never>=>{throw Error('No native pair or assigned utility scope.');};
  const run=createHeldTwoWordCountRun({sessionId,runId,endpoint,signal,pins,current,subscribeRetire,reviewJoin,
    ask:unavailable,executeUtility:unavailable,reviewPlan:async(plan,lease)=>{
    const decision=await reviewPlan(plan,lease);
    if(decision.receipt===lease.receipt&&decision.kind==='ok'&&decision.value===true&&!lease.signal.aborted){
      // Synchronous local retirement, not a model stop or native completion.
      accepted=true;run.stop();
    }
    return decision;
  }},literals[0],literals[1]);
  return Object.freeze({run,previewAccepted:()=>accepted});
}
