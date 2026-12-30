import {it,expect,vi} from 'vitest';
import {createSelectedResultLedger} from '../../src/agent-core/agentSelectedMcpReceipt';
import {formatSelectedMcpResult,type SelectedMcpRun} from '../../src/agent-core/agentSelectedMcp';
import type {ToolResult} from '../../src/agent-core/types';
function run():SelectedMcpRun{return Object.freeze({id:'id',sessionId:'s',taskId:'t',runId:'r',selectedTool:'Plugin.runSelectedRecipe',signal:new AbortController().signal});}
it('requires the exact immutable wrapper, immutable output and identical run before/after status publication',()=>{
  const a=run(),b=run(),ledger=createSelectedResultLedger<SelectedMcpRun>(),actual=ledger.mint(a,'3');
  expect(Object.isFrozen(actual)).toBe(true);expect(Object.isFrozen(actual.output)).toBe(true);
  expect(ledger.read(actual,a)).toEqual({answer:'3'});expect(ledger.read(actual,a)).toBe(actual.output);
  expect(ledger.read(actual,b)).toBeUndefined();expect(ledger.read({...actual},a)).toBeUndefined();
  expect(ledger.read(Object.freeze({...actual,success:false}),a)).toBeUndefined();
  expect(ledger.read(Object.freeze({...actual,output:Object.freeze({answer:'3'})}),a)).toBeUndefined();
  expect(formatSelectedMcpResult(actual,a)).toBeUndefined(); // other ledger is not the runtime's ledger
});
it('rejects fabricated result accessors before inspecting data or querying any run authority',()=>{
  const spy=vi.fn(()=>{throw Error('not a genuine result');});
  const fabricated=Object.freeze(Object.defineProperties({},{success:{enumerable:true,get:spy},output:{enumerable:true,get:spy}})) as ToolResult;
  expect(formatSelectedMcpResult(fabricated,run())).toBeUndefined();expect(spy).not.toHaveBeenCalled();
});
