import type {Tool} from './types';

// Fixed descriptor only: never import any runtime preset, React, workflow
// runner or registry here. Registry construction is synchronous and may be
// reached from either side of the runtime workflow import graph.
export const presetToolName='Workflow.runTextPreset';
export const workflowPresetUnavailable='The selected task workflow is no longer available. Select the preset and send a new task.';
export const workflowPresetInvalid='Choose a saved bounded text preset and supply exact nonblank text (at most 2 KiB). Use local Ollama, tools enabled, and no selected note or attachment.';
export const workflowPresetNoProposal='The model did not propose the selected workflow. No workflow step ran.';
export const workflowPresetStopped='The approved text preset stopped without a final result. Previously approved local steps may have completed.';
export const RunAgentPresetTool:Tool={
  name:presetToolName,category:'System',requiresConfirmation:true,isDestructive:false,
  description:'Run only the saved bounded local text preset explicitly named and supplied with text by the user for this task. Propose only its exact name. The app reviews the selected preset and requires fresh approval for every step. No other saved preset is offered.',
  schema:{type:'object',properties:{name:{type:'string',maxLength:60}},required:['name'],additionalProperties:false},
  async execute(){return {success:false,output:null,error:workflowPresetUnavailable,duration_ms:0};},
};
