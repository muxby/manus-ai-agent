import {describe,expect,it,vi} from 'vitest';
import type {ToolResult} from '../../src/agent-core/types';
import {formatAgentPresetResult,formatAgentPresetDenial,type AgentWorkflowRun} from '../../src/agent-core/agentWorkflowPreset';
import {isAgentWorkflowStepDenial} from '../../src/tools/registry';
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
  it('binds distinct no-plan and no-step outcomes to the exact result and live run domain',()=>{
    const a=run(),b=run(),ledger=createPresetResultLedger<AgentWorkflowRun>();
    const denied=ledger.deny(a,'plan'),step=ledger.deny(a,'step');
    expect(Object.isFrozen(denied)).toBe(true);expect(ledger.read(denied,a)).toBeUndefined();
    expect(ledger.denial(denied,a)).toBe('Permission not granted for this preset. No workflow step ran.');
    expect(ledger.denial(step,a)).toMatch(/earlier approved steps may have completed/);
    expect(ledger.denial({...denied},a)).toBeUndefined();expect(ledger.denial(denied,b)).toBeUndefined();
    expect(ledger.denial(Object.freeze({success:false,output:null,error:'Permission not granted for this preset. No workflow step ran.',duration_ms:0}),a)).toBeUndefined();
    expect(formatAgentPresetDenial(denied,a)).toBeUndefined(); // test ledger is not the production mint
  });
  it('refuses fabricated results and another ledger without invoking attacker accessors',()=>{
    const a=run();const read=vi.fn(()=>{throw Error('should not be inspected');});
    const fabricated=Object.freeze(Object.defineProperties({},{
      success:{enumerable:true,get:read},output:{enumerable:true,get:read}})) as ToolResult;
    expect(formatAgentPresetResult(fabricated,a)).toBeUndefined();expect(formatAgentPresetDenial(fabricated,a)).toBeUndefined();
    expect(isAgentWorkflowStepDenial(fabricated,{})).toBe(false);expect(read).not.toHaveBeenCalled();
    const unrelated=createPresetResultLedger<AgentWorkflowRun>().mint(a,{kind:'text',text:'unrelated'});
    expect(formatAgentPresetResult(unrelated,a)).toBeUndefined();
  });
});
