// TEST-ONLY synthetic coordinator contract. Never imported from src.
// Vitest replaces the actual registry's read/consume verifier in the two
// synthetic kernel files with this fixture. No production mint exists.
type AssignedUtilityRegistryObservation=object;
import type {TeamWorkerLease,TeamWorkerRequest,TeamMember,TeamOwnerPins} from '../../../src/agent-core/genuineTeamRuntime';
import type {ToolResult} from '../../../src/agent-core/types';
type Fixture={lease:TeamWorkerLease;request:TeamWorkerRequest;sessionId:string;runId:string;
  member:TeamMember|null;pins:TeamOwnerPins;endpoint:string;result:ToolResult};
const fixtures=new WeakMap<object,Fixture>();
export function testObservation(lease:TeamWorkerLease,request:TeamWorkerRequest,pins:TeamOwnerPins,result:ToolResult):AssignedUtilityRegistryObservation{
  const receipt=Object.freeze({}) as AssignedUtilityRegistryObservation;
  fixtures.set(receipt,{lease,request,sessionId:lease.sessionId,runId:lease.runId,member:lease.member,pins,endpoint:lease.endpoint,result});
  return receipt;
}
export function verifyTestObservation(receipt:unknown,lease:TeamWorkerLease,request:TeamWorkerRequest,sessionId:string,runId:string,
  member:TeamMember|null,pins:TeamOwnerPins,endpoint:string):ToolResult|null{
  const f=receipt&&typeof receipt==='object'?fixtures.get(receipt):undefined;
  if(!f||f.lease!==lease||f.request!==request||f.sessionId!==sessionId||f.runId!==runId||f.member!==member||f.endpoint!==endpoint||
    f.pins.owner!==pins.owner||f.pins.recipient!==pins.recipient||f.pins.queue!==pins.queue||f.pins.storage!==pins.storage)return null;
  fixtures.delete(receipt as object);return f.result;
}
