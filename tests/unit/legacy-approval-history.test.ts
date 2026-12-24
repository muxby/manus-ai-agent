import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isResolvedLegacyRecord, legacyApprovalPresentation, legacyApprovalRows, mayAppendLegacyRecord, newLegacyApprovalRecord } from '../../src/lib/legacyApprovalHistory';

const canary='PRIVATE_SYNTHETIC_LEGACY_RECORD';
describe('legacy approval history is not an authorization source',()=>{
  it('presents only allowlisted metadata, never raw request id, context, prose or session',()=>{
    const result=legacyApprovalPresentation({
      id:canary,sessionId:canary,actionDescription:canary,context:{secret:canary},
      breakpointType:'CONFIRM_DESTRUCTIVE',status:'pending',createdAt:1234,
    });
    expect(result).toEqual({kind:'Destructive action',status:'Unresolved record (not active)',timestamp:'1970-01-01T00:00:01.234Z'});
    expect(JSON.stringify(result)).not.toContain(canary);
  });
  it.each([
    ['approved','Recorded approved (unverified)'],
    ['denied','Recorded denied (unverified)'],
    ['expired','Recorded expired (unverified)'],
    ['pending','Unresolved record (not active)'],
    [canary,'Unknown status (unverified)'],
  ])('labels %s as recorded/unverified rather than a live decision', (status,expected)=>{
    const result=legacyApprovalPresentation({status,breakpointType:canary,createdAt:Infinity});
    expect(result).toEqual({kind:'Legacy breakpoint',status:expected,timestamp:null});
    expect(JSON.stringify(result)).not.toContain(canary);
  });
  it('bounds historical rendering and tolerates malformed persisted values without changing them',()=>{
    const old=Array.from({length:12},(_,i)=>({id:String(i),status:'pending',actionDescription:canary}));
    expect(legacyApprovalRows(old)).toHaveLength(8);
    expect(old).toHaveLength(12);
    expect(legacyApprovalRows(null)).toEqual([]);
    expect(legacyApprovalRows([null,123,{},'wrong'])).toEqual([{kind:'Legacy breakpoint',status:'Unknown status (unverified)',timestamp:null}]);
  });
  it('new legacy records are metadata-only, ignoring old freeform payloads',()=>{
    const input={id:'fixture',sessionId:'test-session',breakpointType:canary,actionDescription:canary,context:canary};
    expect(newLegacyApprovalRecord(input,123)).toEqual({id:'fixture',sessionId:'test-session',actionDescription:'Legacy breakpoint event',status:'pending',createdAt:123});
    expect(newLegacyApprovalRecord({...input,breakpointType:'CONFIRM_EXPENSIVE'},123)).toMatchObject({breakpointType:'CONFIRM_EXPENSIVE'});
  });
  it('never replaces an old same-id status or silently drops old history to admit a new record',()=>{
    const entries=[{id:'old',status:'approved',context:canary}];
    expect(mayAppendLegacyRecord(entries,'old')).toBe(false);
    expect(mayAppendLegacyRecord(entries,'new')).toBe(true);
    const full=Array.from({length:100},(_,i)=>({id:String(i),status:'pending'}));
    expect(mayAppendLegacyRecord(full,'new')).toBe(false);
    expect(full).toHaveLength(100);
    expect(entries).toEqual([{id:'old',status:'approved',context:canary}]);
    expect(mayAppendLegacyRecord({},'new')).toBe(false);
  });
  it('explicit clear identifies only known stored terminal statuses, not pending/unknown data',()=>{
    expect(['approved','denied','expired','pending','unknown',undefined].map(status=>isResolvedLegacyRecord({status})))
      .toEqual([true,true,true,false,false,false]);
    expect(isResolvedLegacyRecord(null)).toBe(false);
  });
  it('the legacy header has no resolve action or native invocation and duplicate modal is not mounted',()=>{
    const source=(file:string)=>readFileSync(fileURLToPath(new URL('../../src/'+file,import.meta.url)),'utf8');
    const header=source('components/agent/ApprovalCenter.tsx');
    const canvas=source('components/layout/WorkspaceCanvas.tsx');
    expect(header).not.toMatch(/agent_resolve_breakpoint|resolveRequest|onClick=\{\(\) => resolve\(/);
    expect(header).toContain('not active approvals');
    expect(header).toContain('onClick={clearResolved}');
    expect(canvas).not.toContain('BreakpointModal');
    expect(existsSync(fileURLToPath(new URL('../../src/components/AgentCoordination/BreakpointModal.tsx',import.meta.url)))).toBe(false);
    const actual=source('components/layout/PermissionPromptOverlay.tsx');
    expect(actual).toContain('permissionManager.on(\'request\', handleRequest)');
    expect(actual).toContain('Allow once');
    expect(actual).toContain('Deny');
  });
});
