import React,{useState} from 'react';
import { PARALLEL_TEXT_KINDS,MAX_PARALLEL_INPUT } from '../../lib/workflowPureText';
import { readParallelPair,parallelOperationLabel,type ParallelPair } from './workflowParallelPair';

export function ParallelPairConfigurator({index,configured,disabled,onApply}:{
  index:number;configured:ParallelPair|null;disabled:boolean;onApply:(pair:ParallelPair|undefined)=>void;
}){
  const [first,setFirst]=useState<string>(configured?.first??'');
  const [second,setSecond]=useState<string>(configured?.second??'');
  const proposal=readParallelPair({first,second,join:'ordered-lf'});
  const changed=!!proposal&&(!configured||proposal.first!==configured.first||proposal.second!==configured.second);
  const field='nodrag nowheel w-full rounded border border-border-subtle bg-bg-primary p-1 text-xs';
  return <fieldset className="rounded border border-border-subtle p-2" disabled={disabled}>
    <legend className="px-1 text-[10px] font-bold">Parallel text pair {index}</legend>
    <p className="mb-2 text-[10px] text-text-tertiary">Configure two distinct local operations. Only Text input → one configured pair can run. Both exact branch approvals precede two separate workers; a third approval joins First then one LF then Second. Input limit {MAX_PARALLEL_INPUT.toLocaleString('en-US')} characters.</p>
    <label className="block text-[10px] font-bold">First operation {index}
      <select aria-label={'First operation '+index} className={field} value={first} onChange={event=>setFirst(event.target.value)}>
        <option value="">Choose operation</option>
        {PARALLEL_TEXT_KINDS.map(kind=><option key={kind} value={kind}>{parallelOperationLabel(kind)}</option>)}
      </select>
    </label>
    <label className="mt-1 block text-[10px] font-bold">Second operation {index}
      <select aria-label={'Second operation '+index} className={field} value={second} onChange={event=>setSecond(event.target.value)}>
        <option value="">Choose operation</option>
        {PARALLEL_TEXT_KINDS.map(kind=><option key={kind} value={kind}>{parallelOperationLabel(kind)}</option>)}
      </select>
    </label>
    {first&&second&&first===second&&<p role="status" className="text-[10px] text-amber-300">Choose two distinct operations.</p>}
    {configured&&<p className="mt-1 text-[10px] text-text-secondary">Applied pair: {parallelOperationLabel(configured.first)} / {parallelOperationLabel(configured.second)}.</p>}
    {(first!==(configured?.first??'')||second!==(configured?.second??''))&&<p className="mt-1 text-[10px] text-amber-300">Unapplied choices. Run uses only the applied configuration.</p>}
    <button type="button" className="mt-2 rounded border border-border-subtle bg-bg-primary px-2 py-1 text-xs font-semibold text-text-primary hover:bg-bg-tertiary disabled:opacity-50"
      disabled={disabled||!changed} onClick={()=>{if(!disabled&&proposal&&changed)onApply(proposal);}}>Apply parallel text pair</button>
    {configured&&<button type="button" disabled={disabled} className="mt-1 rounded border border-border-subtle px-2 py-1 text-xs text-text-tertiary hover:text-text-secondary disabled:opacity-50"
      onClick={()=>{if(!disabled)onApply(undefined);}}>Remove pair configuration</button>}
  </fieldset>;
}
