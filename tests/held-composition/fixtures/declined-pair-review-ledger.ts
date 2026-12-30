// Playwright-only import, never imported by src. Exercises the real local
// report dialog with two genuine 'not-granted' phase returns. No registry
// observation is minted, neither tool executes, no provider is contacted.
import {createHeldTwoWordCountRun,claimTeamPhaseEffect} from '../../../src/agent-core/genuineTeamRuntime';
type Scope=Omit<Parameters<typeof createHeldTwoWordCountRun>[0],'ask'|'executeUtility'>;
export function createHeldPairReviewLedger(s:Scope,lits:readonly [string,string]){
  const run=createHeldTwoWordCountRun({...s,async ask(r,l){
    if(r.phase!=='propose'||!['catalog','generation'].every(effect=>
      claimTeamPhaseEffect(l,s.sessionId,s.runId,l.kind,l.member,s.pins,s.endpoint,effect as 'catalog'|'generation',r)))throw Error('Fixture proposal refused');
    return {kind:'ok',receipt:l.receipt,value:JSON.stringify({kind:'use',tool:r.assignment.tool,text:r.assignment.literal})};
  },async executeUtility(_r,l){
    // This test fixture cannot approve, execute or mint an observation.
    return {kind:'ok',receipt:l.receipt,value:{kind:'not-granted'}};
  }},lits[0],lits[1]);
  return Object.freeze({run,previewAccepted:()=>false});
}
