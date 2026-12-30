import {describe,expect,it,vi} from 'vitest';
import type {ToolResult} from '../../src/agent-core/types';
import {formatAgentPresetResult,type AgentWorkflowRun} from '../../src/agent-core/agentWorkflowPreset';
import {createPresetResultLedger} from '../../src/agent-core/workflows/presetResultReceipt';
const run=():AgentWorkflowRun=>Object.freeze({sessionId:'s',taskId:'t',runId:'r',name:'n',signal:new AbortController().signal});
describe('run-bound selected preset result receipt',()=>{
  it('admits only the exact immutable result+payload for the exact originating run',()=>{
    const ledger=createPresetResultLedger<AgentWorkflowRun>(),a=run(),b=run();
    const result=ledger.mint(a,{kind:'word-count',words:3});
    expect(Object.isFrozen(result)).toBe(true);expect(Object.isFrozen(result.output)).toBe(true);
    expect(ledger.read(result,a)).toEqual({kind:'word-count',words:3});
    expect(ledger.read(result,b)).toBeUndefined();
    expect(ledger.read({...result},a)).toBeUndefined();
    expect(ledger.read(Object.freeze({...result,output:Object.freeze({kind:'word-count',words:3})}),a)).toBeUndefined();
    expect(ledger.read(result,a)).toBe(result.output); // inspector before and after the UI event
  });
  it('refuses fabricated results and another ledger without invoking attacker accessors',()=>{
    const a=run();const read=vi.fn(()=>{throw Error('should not be inspected');});
    const fabricated=Object.freeze(Object.defineProperties({},{
      success:{enumerable:true,get:read},output:{enumerable:true,get:read}})) as ToolResult;
    expect(formatAgentPresetResult(fabricated,a)).toBeUndefined();expect(read).not.toHaveBeenCalled();
    const unrelated=createPresetResultLedger<AgentWorkflowRun>().mint(a,{kind:'text',text:'unrelated'});
    expect(formatAgentPresetResult(unrelated,a)).toBeUndefined();
  });
});
