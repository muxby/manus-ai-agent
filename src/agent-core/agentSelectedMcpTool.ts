import type {Tool} from './types';
export const selectedMcpName='MCP.callSelectedLocal';
export const selectedMcpUnavailable='This selected local MCP task is no longer available. Return to Settings, discover the tool and prepare a new task.';
export const selectedMcpStopped='The selected MCP task stopped. A request might already have been sent to the selected local server; no retry or fallback was sent.';
export const selectedMcpDenied='Permission not granted. No selected MCP call was started.';
export const selectedMcpTransferDenied='The selected MCP call completed, but permission to share its result with the local model was not granted. No summary request was sent.';
export const SelectedMcpTool:Tool={
  name:selectedMcpName,category:'System',requiresConfirmation:true,isDestructive:false,
  description:'Only the exact opaque reference prepared by the user from a current local MCP discovery and validated argument preview. The actual server call and local model result transfer require separate approvals. No other MCP tool is offered.',
  schema:{type:'object',properties:{id:{type:'string',maxLength:36}},required:['id'],additionalProperties:false},
  async execute(){return {success:false,output:null,error:selectedMcpUnavailable,duration_ms:0};},
};
export const selectedDocumentName='Browser.readSelectedDocument';
export const selectedDocumentStopped='The selected document task stopped. No fallback or retry was sent.';
export const selectedDocumentDenied='Permission not granted. No document read was started.';
export const selectedDocumentTransferDenied='The document was read, but permission to share its excerpt with the local model was denied. No interpretation request was sent.';
export const SelectedDocumentTool:Tool={
  name:selectedDocumentName,category:'System',requiresConfirmation:true,isDestructive:false,
  description:'Only one explicitly selected public RFC or bundled plain-text document. The credentialless read and any exact excerpt transfer to the local model require separate approvals.',
  schema:{type:'object',properties:{id:{type:'string',maxLength:36}},required:['id'],additionalProperties:false},
  async execute(){return {success:false,output:null,error:'Stage the exact document in the Browser panel first.',duration_ms:0};},
};

export const selectedPluginName='Plugin.runSelectedRecipe';
export const selectedPluginStopped='The selected recipe task stopped. No fallback or retry was sent.';
export const selectedPluginDenied='Permission not granted. The selected recipe did not run.';
export const SelectedPluginTool:Tool={name:selectedPluginName,category:'System',requiresConfirmation:true,isDestructive:false,
  description:'Run only an explicitly enabled local-text/v1 recipe on its exact reviewed text, once. No files, network, arbitrary code, or disclosure of input or output to a model.',
  schema:{type:'object',properties:{id:{type:'string',maxLength:36}},required:['id'],additionalProperties:false},
  async execute(){return {success:false,output:null,error:'Stage the exact enabled recipe from Plugins first.',duration_ms:0};},
};
