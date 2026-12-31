// Backwards-compatible editor import. Both the editor and the selected task
// run the same validated engine; there is no independent simulated runner.
export { MAX_WORKFLOW_INPUT, MAX_WORKFLOW_STEPS, canStopTextWorkflow, stopTextWorkflow,
  startTextWorkflow, previewTextWorkflow, validateTextWorkflow } from '../../agent-core/workflows/WorkflowRunner';
