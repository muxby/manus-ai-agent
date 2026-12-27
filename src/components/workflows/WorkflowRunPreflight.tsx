import React from 'react';

type Props = Readonly<{
  problem: string | null;
  running: boolean;
  modalOpen: boolean;
  hasInput: boolean;
  inputProblem?: string;
  plan: readonly string[];
  showOrdinaryPlan: boolean;
  maxSteps: number;
  parallel?:boolean;
  lineIteration?:boolean;
}>;

// Presentation only: the editor's existing compiler and runner still own
// validation, approval, execution and cancellation. Run text is not a prop.
export function WorkflowRunPreflight({problem, running, modalOpen, hasInput, inputProblem, plan, showOrdinaryPlan, maxSteps,parallel=false,lineIteration=false}: Props) {
  const readiness = running ? 'Workflow in progress. Wait for its result or choose Stop Run.'
    : modalOpen ? 'Close the editor dialog before running the workflow.'
    : problem ?? inputProblem ?? (!hasInput ? 'Enter input text to run this diagram.'
      :lineIteration?'Ready for the bounded local line iteration. Each exact nonblank line and the ordered join require separate approvals.'
      :parallel?'Ready for the local parallel text pair. Both branch approvals precede the workers; Join needs a separate approval.'
      :'Ready to run locally. Each operation requires approval.');
  return <>
    <p id="workflow-run-requirements" role="status" className="text-[10px] break-words text-text-primary">{readiness}</p>
    {!problem && showOrdinaryPlan && plan.length>0 && (
      <details className="rounded border border-border-subtle p-2 text-[10px]">
        <summary className="cursor-pointer font-semibold text-text-primary">Planned local operations ({plan.length})</summary>
        <p className="my-1 text-text-tertiary">{lineIteration?'Preview contains only the planned nonblank line count and ordered join. Review the exact local text after Run; each operation requires fresh approval.'
          :parallel
          ?'Preview only. Each branch needs separate approval before the two workers start, then the ordered Join needs a third approval. No run text or model is used.'
          :'Preview of the open diagram only. Each executed operation needs fresh approval. Both condition alternatives are listed; only the chosen branch runs. No run text or model is used.'}</p>
        <ol aria-label="Planned local operation plan" className="list-decimal space-y-1 pl-4 break-words">
          {plan.map((label,index)=><li key={index}>{label}</li>)}
        </ol>
      </details>
    )}
    <details className="text-[10px] text-text-tertiary">
      <summary className="cursor-pointer">Workflow rules</summary>
      <p>Up to {maxSteps} planned local operations (count every repeat append and both conditional alternatives). Fork text into branches; only Join text may receive two parents, one at First and one at Second. A join inserts one line break. One If text contains may choose Match or Otherwise; conditional workflows cannot use Join text. Repeat text makes a fixed number of copies, not a programmable loop. Review text shows the current local text and continues unchanged only after approval. One Split first line needs two distinct connected outputs (First line and Rest), removes only the first CRLF, CR or LF, and runs branches sequentially. Do not combine it with a condition or named Sub-Workflow. A named Sub-Workflow runs a bounded local text snapshot; its child operations count toward the same limit. Word count ends its branch. Ordinary operations run one-by-one with approval. The configured Parallel text pair is a separate terminal two-worker subset with two branch approvals and a third ordered Join approval; unconfigured Parallel remains diagram-only. The separate terminal For each nonblank line step performs fixed Normalize whitespace on 2–5 nonblank LF-separated lines sequentially, then an explicitly approved ordered join. Blank lines are skipped. No AI model is used.</p>
    </details>
  </>;
}
