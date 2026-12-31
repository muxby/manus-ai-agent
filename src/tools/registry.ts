/**
 * ToolRegistry with Pluggable Tool Discovery
 * Task 6: Uses ToolDiscoveryService for dynamic tool management
 */

import { Tool, ToolCategory, ToolContext, ToolResult } from './types';
import type { WorkspaceDestination } from '../agent-core/types';
import { WriteBlackboardTool, ReadBlackboardTool } from './system/blackboard';
import {
  ReadFileTool, WriteFileTool, ListDirectoryTool, SearchFilesTool,
  CreateZipTool, ExtractZipTool, CopyItemsTool, MoveItemsTool,
  DeleteItemsTool, GetFileInfoTool, GetDirectorySizeTool, BatchRenameTool,
  CaptureScreenshotTool, DownloadFileTool, GetSystemMemoryTool,
  GetRunningProcessesTool, GetDiskUsageTool, GetSystemUptimeTool,
  GetSystemInfoTool, KillProcessTool
} from './filesystem';
import { ExecutePythonTool, ExecuteNodeTool, ExecuteBashTool } from './code';
import { WebSearchTool, FetchDocumentTool, KnowledgeSearchTool } from './knowledge';
import { RegexMatchTool, GeneratePasswordTool, GenerateUuidTool, PrettyJsonTool, ValidateJsonTool, Base64EncodeTool, Base64DecodeTool, TextHashTool, TextDiffTool, WordCountTool, SlugifyTool, TextTruncateTool, DetectLanguageTool, HtmlToTextTool, NumberBaseConvertTool, CronNextFireTool, ColorConvertTool, UrlParseTool, UrlShortenTool, FileHashTool, ReadFileLinesTool, JsonSchemaValidateTool, GenerateRandomIntTool, GenerateRandomFloatTool } from './utilities';
import { getWorkspace, workspaceTools, ReadWorkspaceLinesTool, prepareWorkspaceLines, workspaceLinesCurrent, readApprovedWorkspaceLines,
  FindWorkspaceLiteralLinesTool, prepareWorkspaceLiteralSearch, workspaceLiteralSearchCurrent, readApprovedWorkspaceLiteralLines,
  retireWorkspaceLiteralSearch, workspaceLiteralSearchInvalid, requestWorkspaceLiteralSearchConsent } from './workspace';
import { commitNewText, CreateWorkspaceTextTool, getOutputFolder, newTextProposal, outputTarget } from './workspace/output';
import { captureOutputApprovalLifetime } from '../lib/workspaceOutputApproval';
import { attachmentRecipient, attachmentUnavailable, findAttachment, isHtmlAttachment, readApprovedAttachment, ReadAttachmentTool } from './attachments';
import { LOOPBACK_READ_DISCLOSURE } from './loopbackReadDisclosure';
import { findMemoryNote, memoryNoteRecipient, memoryNoteUnavailable, readApprovedMemoryNote, ReadMemoryNoteTool } from './memoryNotes';
import { toolDiscovery } from './ToolDiscoveryService';
import { permissionManager } from '../agent-core/security/permissions';
import { auditService } from '../agent-core/security/audit';

import { defaultUtilities, prepareUtilityInput } from './utilityInput';
import { getWorkflowTextTool, prepareWorkflowTextInput, MAX_WORKFLOW_INPUT } from './workflowTextTools';
// Keep the registered descriptor free of workflow/registry runtime imports.
// Runtime guards are loaded only during an exact requested execution.
import {SelectedMcpTool,SelectedDocumentTool,SelectedPluginTool,selectedPluginName,selectedMcpName,selectedDocumentName} from '../agent-core/agentSelectedMcpTool';
import {RunAgentPresetTool,workflowPresetStopped} from '../agent-core/agentWorkflowPresetTool';

export { MAX_WORKFLOW_INPUT };

// A failed result shape is not evidence of an actual reviewed step denial.
const workflowDenials=new WeakMap<object,object>();
export function isAgentWorkflowStepDenial(value:unknown,step:object):boolean{
  return !!value&&typeof value==='object'&&!!step&&typeof step==='object'&&workflowDenials.get(value)===step;
}
export class PermissionDeniedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermissionDeniedError';
  }
}

function destinationKey(target: WorkspaceDestination | undefined): string | undefined {
  return target ? JSON.stringify([target.provider, target.model, target.endpoint]) : undefined;
}

export class ToolRegistry {
  private tools: Map<string, Tool> = new Map();

  constructor(private readonly agentOnly = true) {
    if (agentOnly) {
      // Only capabilities backed by real, scoped implementations reach a model.
      // Legacy raw paths, shell commands, network and desktop APIs are not a sandbox.
      for (const tool of [
        ...workspaceTools, CreateWorkspaceTextTool, ReadAttachmentTool, ReadMemoryNoteTool, RunAgentPresetTool, SelectedMcpTool, SelectedDocumentTool, SelectedPluginTool, ...defaultUtilities,
      ]) this.register(tool);
      return;
    }
    // System tools
    this.register(new WriteBlackboardTool());
    this.register(new ReadBlackboardTool());

    // Filesystem tools
    this.register(ReadFileTool);
    this.register(WriteFileTool);
    this.register(ListDirectoryTool);
    this.register(SearchFilesTool);
    this.register(CreateZipTool);
    this.register(ExtractZipTool);
    this.register(CopyItemsTool);
    this.register(MoveItemsTool);
    this.register(DeleteItemsTool);
    this.register(GetFileInfoTool);
    this.register(GetDirectorySizeTool);
    this.register(BatchRenameTool);
    this.register(CaptureScreenshotTool);
    this.register(DownloadFileTool);
    this.register(GetSystemMemoryTool);
    this.register(GetRunningProcessesTool);
    this.register(GetDiskUsageTool);
    this.register(GetSystemUptimeTool);
    this.register(GetSystemInfoTool);
    this.register(KillProcessTool);

    // Code execution tools
    this.register(ExecutePythonTool);
    this.register(ExecuteNodeTool);
    this.register(ExecuteBashTool);

    // Knowledge tools
    this.register(WebSearchTool);
    this.register(FetchDocumentTool);
    this.register(KnowledgeSearchTool);

    // Utility tools
    this.register(RegexMatchTool);
    this.register(GeneratePasswordTool);
    this.register(GenerateUuidTool);
    this.register(PrettyJsonTool);
    this.register(ValidateJsonTool);
    this.register(Base64EncodeTool);
    this.register(Base64DecodeTool);
    this.register(TextHashTool);
    this.register(TextDiffTool);
    this.register(WordCountTool);
    this.register(SlugifyTool);
    this.register(TextTruncateTool);
    this.register(DetectLanguageTool);
    this.register(HtmlToTextTool);
    this.register(NumberBaseConvertTool);
    this.register(CronNextFireTool);
    this.register(ColorConvertTool);
    this.register(UrlParseTool);
    this.register(UrlShortenTool);
    this.register(FileHashTool);
    this.register(ReadFileLinesTool);
    this.register(JsonSchemaValidateTool);
    this.register(GenerateRandomIntTool);
    this.register(GenerateRandomFloatTool);

    // Register builtins with ToolDiscoveryService
    for (const tool of this.tools.values()) {
      toolDiscovery.registerBuiltin(tool);
    }

    // Scan for dynamically discovered tools
    toolDiscovery.scanForTools();
  }

  register(tool: Tool) {
    this.tools.set(tool.name, tool);
    toolDiscovery.registerBuiltin(tool);
  }

  getByName(name: string): Tool | undefined {
    // Check local registry first
    const local = this.tools.get(name);
    if (local || this.agentOnly) return local;

    // Fall back to tool discovery service for dynamically loaded tools
    return toolDiscovery.getTool(name);
  }

  getByCategory(category: ToolCategory): Tool[] {
    return Array.from(this.tools.values()).filter(t => t.category === category);
  }

  getAll(): Tool[] {
    // Registered tools also populate discovery; do not repeat their schemas
    // in every model prompt. Preserve local instances, matching getByName.
    if (this.agentOnly) return Array.from(this.tools.values());
    return [
      ...this.tools.values(),
      ...toolDiscovery.getAllBuiltins().filter(tool => !this.tools.has(tool.name)),
    ];
  }

  toSchemaList() {
    return Array.from(this.tools.values()).map(t => ({
      name: t.name,
      description: t.description,
      schema: t.schema,
    }));
  }

  async checkPermissionsSafe(tool: Tool, input: any, signal?: AbortSignal, workspaceId?: string, destination?: WorkspaceDestination, utilityPreview?: string): Promise<boolean> {
    const categoryName = workspaceId ? `workspace:${workspaceId}:${tool.name}` :
      tool.category === 'FileSystem' && tool.isDestructive ? 'filesystem:write'
      : tool.category === 'FileSystem' ? 'filesystem:read'
      : tool.category === 'Code' ? 'code:execution'
      : tool.category === 'Browser' ? 'browser:access'
      : tool.category === 'System' ? 'system:access'
      : 'general';

    let actionDesc = `Execute tool ${tool.name}`;
    if (input && utilityPreview === undefined) {
      if (input.path) actionDesc += ` on ${input.path}`;
      if (input.url) actionDesc += ` on ${input.url}`;
      if (input.command) actionDesc += `: ${String(input.command).slice(0, 80)}`;
    }

    if (workspaceId) {
      if (!destination) return false;
      const label = `${destination.provider}/${destination.model} (${destination.endpoint})`;
      actionDesc += tool.name === 'Workspace.readText'
        ? `. The text will be sent to ${label} and may appear in the session transcript.`
        : `. Selected file names will be sent to ${label}.`;
    }
    return permissionManager.checkPermission(tool.name, categoryName, actionDesc, signal, utilityPreview !== undefined,
      utilityPreview === undefined ? undefined : { kind: 'utility', content: utilityPreview });
  }

  async execute(
    name: string,
    input: unknown,
    context: ToolContext,
    origin?: 'interactive-text-workflow'|'agent-text-workflow-step',
  ): Promise<ToolResult> {
    const agentStep=origin==='agent-text-workflow-step'?context.agentWorkflowStep:undefined;
    const presetRuntime=origin==='agent-text-workflow-step'?await import('../agent-core/agentWorkflowPreset'):undefined;
    if(origin==='agent-text-workflow-step'&&!presetRuntime?.claimAgentPresetStep(agentStep,context,name,input))
      return {success:false,output:null,error:workflowPresetStopped,duration_ms:0};
    const isManualWorkflow = origin === 'interactive-text-workflow'||origin==='agent-text-workflow-step';
    const workflow = isManualWorkflow ? getWorkflowTextTool(name) : undefined;
    const tool = isManualWorkflow ? workflow?.tool : this.getByName(name);
    if (isManualWorkflow) {
      if (!workflow) {
        return { success: false, output: null, error: 'Unsupported workflow tool.', duration_ms: 0 };
      }
      const snapshot = agentStep ? agentStep.input : prepareWorkflowTextInput(name, input);
      if (!snapshot) {
        return { success: false, output: null, error: 'Invalid workflow text.', duration_ms: 0 };
      }
      input = snapshot;
    }
    if (!tool) {
      return { success: false, output: null, error: `Tool "${name}" not found. Available: ${Array.from(this.tools.keys()).join(', ')}`, duration_ms: 0 };
    }

    if(tool===SelectedMcpTool||tool===SelectedDocumentTool||tool===SelectedPluginTool){
      if(origin)return {success:false,output:null,error:'Unsupported selected MCP origin.',duration_ms:0};
      const runtime=await import('../agent-core/agentSelectedMcp');
      return runtime.executeSelectedMcp(input,context,tool===SelectedPluginTool?selectedPluginName:tool===SelectedDocumentTool?selectedDocumentName:selectedMcpName);
    }
    if(tool===RunAgentPresetTool){
      const runtime=await import('../agent-core/agentWorkflowPreset');
      return runtime.executeAgentWorkflowPreset(input,context);
    }
    const agentStepChanged=()=>!!agentStep&&!presetRuntime?.agentPresetStepCurrent(agentStep,context,name,input);
    const cancelled: ToolResult = { success: false, output: null, error: "Tool execution cancelled.", duration_ms: 0 };
    if (context.signal.aborted) return cancelled;

    const prepared = !isManualWorkflow ? prepareUtilityInput(tool, input) : undefined;
    if (prepared && 'error' in prepared) return { success: false, output: null, error: prepared.error, duration_ms: 0 };
    const utility = prepared && 'input' in prepared ? prepared : undefined;
    if (utility) input = utility.input;

    const sessionId=context.sessionId||'default',outputRunId=context.runId,outputSignal=context.signal;
    const actor = workflow&&!agentStep ? 'manual-workflow' : 'agent';

    const attachment = tool === ReadAttachmentTool ? findAttachment(input, context) : undefined;
    const attachmentDestination = attachment ? attachmentRecipient(context) : undefined;
    if (tool === ReadAttachmentTool && (!attachment || !attachmentDestination)) {
      return { success: false, output: null,
        error: !attachment
          ? attachmentUnavailable
          : 'Attachment content is available only when using local Ollama.', duration_ms: 0 };
    }
    const note = tool === ReadMemoryNoteTool ? findMemoryNote(input, context) : undefined;
    const noteRecipient = note ? memoryNoteRecipient(context) : undefined;
    if (tool === ReadMemoryNoteTool && (!note || !noteRecipient)) {
      return { success:false, output:null, error: !note ? memoryNoteUnavailable
        : 'Memory notes may only be read by the selected local Ollama model.', duration_ms:0 };
    }
    const noteChanged = () => note &&
      (note !== findMemoryNote(input, context) || noteRecipient !== memoryNoteRecipient(context));
    const isNewText = tool === CreateWorkspaceTextTool;
    const outputFolder = isNewText ? getOutputFolder(sessionId) : undefined;
    const proposal = outputFolder ? newTextProposal(input) : undefined;
    if (isNewText && (!outputFolder || !proposal || !outputRunId)) {
      return { success: false, output: null, error: !outputFolder
        ? 'Create new text files only in the desktop app with a selected output folder.'
        : !outputRunId ? 'No active run for this output folder.'
        : 'Use a simple .txt name and no more than 4 KiB of plain UTF-8 text.', duration_ms: 0 };
    }
    const isReadWorkspace = !isNewText && tool.name.startsWith('Workspace.');
    const workspace = isReadWorkspace ? getWorkspace(sessionId) : undefined;
    if (isReadWorkspace && !workspace) {
      return { success: false, output: null, error: 'Choose a workspace folder in this session first.', duration_ms: 0 };
    }
    if (workspace && tool.name === 'Workspace.readText' &&
      (typeof (input as { path?: unknown } | null)?.path !== 'string' || !workspace.files.has((input as { path: string }).path))) {
      return { success: false, output: null, error: 'File is not in this selected workspace.', duration_ms: 0 };
    }
    const lineRead = tool === ReadWorkspaceLinesTool ? prepareWorkspaceLines(input,context) : undefined;
    if(tool === ReadWorkspaceLinesTool && !lineRead) {
      return {success:false,output:null,error:'Choose local Ollama and an exact selected workspace file with a valid 1–100 line range.',duration_ms:0};
    }
    if(lineRead)input=lineRead.input;
    const literalSearch = tool === FindWorkspaceLiteralLinesTool ? prepareWorkspaceLiteralSearch(input, context) : undefined;
    if (tool === FindWorkspaceLiteralLinesTool && !literalSearch) {
      return { success: false, output: null, error: workspaceLiteralSearchInvalid, duration_ms: 0 };
    }
    if (literalSearch) input = literalSearch.input;
    const workspaceDestination = workspace || outputFolder ? context.workspaceDestination?.() : undefined;
    const outputRecipient=outputFolder&&workspaceDestination?Object.freeze({
      provider:workspaceDestination.provider,model:workspaceDestination.model,endpoint:workspaceDestination.endpoint,
    }):undefined;
    const approvedDestination=destinationKey(outputRecipient??workspaceDestination);
    if((workspace||outputFolder)&&(!approvedDestination||outputFolder&&(!outputRecipient||
      [outputRecipient.provider,outputRecipient.model,outputRecipient.endpoint].some(value=>typeof value!=='string'||!value)))){
      return { success: false, output: null, error: 'The selected model destination could not be verified for workspace access.', duration_ms: 0 };
    }
    // A remembered approval applies to this selection and exact recipient, not
    // a different provider, model, custom API path, file, or later directory.
    const permissionScope = workspace && JSON.stringify([workspace.id,
      tool.name === 'Workspace.readText' ? (input as {path: string}).path : null, approvedDestination]);
    const workspaceChanged = () => workspace &&
      (workspace !== getWorkspace(sessionId) || approvedDestination !== destinationKey(context.workspaceDestination?.()) ||
       (lineRead !== undefined && !workspaceLinesCurrent(lineRead,context)) ||
       (literalSearch !== undefined && !workspaceLiteralSearchCurrent(literalSearch,context)));
    const outputApproval=outputFolder?captureOutputApprovalLifetime(sessionId,outputFolder.owner.epoch):undefined;
    if(outputFolder&&!outputApproval)return {success:false,output:null,error:'Review output creation in its current workspace session.',duration_ms:0};
    const sameRun=()=>context.sessionId===sessionId&&context.runId===outputRunId&&context.signal===outputSignal&&!outputSignal.aborted;
    const outputCurrent=()=>!!outputFolder&&!!outputApproval&&outputApproval.current()&&sameRun()&&outputFolder===getOutputFolder(sessionId)&&
      approvedDestination===destinationKey(context.workspaceDestination?.())&&outputFolder===getOutputFolder(sessionId)&&sameRun()&&outputApproval.current();
    const outputChanged=()=>!!outputFolder&&!outputCurrent();
    const outputScope=outputFolder&&outputRunId?Object.freeze({sessionId,runId:outputRunId,signal:outputSignal,current:outputCurrent}):undefined;
    try{
    await auditService.writeLog({
      session_id: sessionId,
      event_type: 'tool_execution_start',
      actor,
      tool_name: tool.name,
    });

    let exactStepNotGranted=false;
    try {
      // The start audit may yield to a changed folder or recipient. Do not
      // open a stale workspace permission prompt after that boundary.
      if(agentStepChanged())throw Error(workflowPresetStopped);
      if(workspaceChanged())throw Error('Workspace selection or model destination changed. Request access again.');
      if(outputChanged())throw Error('Output folder, run or model destination changed. Request access again.');
      let isGranted: boolean;
      if (literalSearch) {
        if (!workspaceLiteralSearchCurrent(literalSearch, context)) throw Error('Workspace literal search selection or local recipient changed. Request access again.');
        isGranted = await requestWorkspaceLiteralSearchConsent(literalSearch, context);
      } else if(lineRead){
        if(!workspaceLinesCurrent(lineRead,context))throw Error('Workspace line selection or local recipient changed. Request access again.');
        isGranted=await permissionManager.checkPermission(tool.name,'workspace:read-lines',
          `Read lines ${lineRead.input.startLine}–${lineRead.input.endLine} of “${lineRead.input.path}” and send the text to ${lineRead.recipient}. It may appear in this session’s transcript. ${LOOPBACK_READ_DISCLOSURE} Allow once only.`,
          context.signal,true,{kind:'utility',content:lineRead.jsonPreview});
      } else if (note && noteRecipient) {
        if (noteChanged()) throw Error(memoryNoteUnavailable);
        isGranted = await permissionManager.checkPermission(tool.name, 'memory-note:read',
          context.memoryNoteLookup
            ? `Read the selected memory note “${note.title}” locally for the explicit exact digit lookup. The verified result may appear in this session’s transcript. ${noteRecipient} proposed the read; the note text will not be sent back to the model for this lookup. Allow once only.`
            : `Read the selected memory note “${note.title}” and send its text to ${noteRecipient}. It may appear in this session’s transcript. ${LOOPBACK_READ_DISCLOSURE} Allow once only.`,
          context.signal, true, {kind:'note',content:note.text});
      } else if (attachment && attachmentDestination) {
        if (attachment !== findAttachment(input, context) || attachmentDestination !== attachmentRecipient(context)) throw Error(attachmentUnavailable);
        const html=isHtmlAttachment(attachment);
        isGranted = await permissionManager.checkPermission(tool.name, html?'attachment:html-extract':'attachment:read',
          html
            ? `read and extract plain text from “${attachment.name}” inside Manus. No markup or extracted text is sent by this approval. The extracted text requires a separate preview and transfer approval.`
            : `read “${attachment.name}” and send the text to ${attachmentDestination}. It may appear in this session’s transcript. ${LOOPBACK_READ_DISCLOSURE}`,
          context.signal, true);
      } else if(outputFolder&&proposal&&outputRecipient&&outputScope){
        const producer=`${outputRecipient.provider}/${outputRecipient.model} (${outputRecipient.endpoint})`;
        if(!outputCurrent())throw Error('Output folder, run or model destination changed. Request access again.');
        isGranted=await permissionManager.checkPermission(tool.name,'workspace:new-text',
          `create one new text file drafted by ${producer}, without replacing any existing file`,outputScope.signal,true,Object.freeze({
            owner:sessionId,target:outputTarget(outputFolder,proposal),content:proposal.text,
            followup:'Allow once opens a desktop confirmation. The file is created only after you confirm there too.',
          }));
      } else if (workflow&&agentStep) {
        // Same fixed implementation and input validation as the manual
        // workflow; the agent-owned route has an exact fresh step review.
        if(agentStepChanged())throw Error(workflowPresetStopped);
        isGranted=await permissionManager.checkPermission(tool.name,'agent-workflow:step',
          `Approve local preset step ${agentStep.position}: ${workflow.label}. No text is sent to the model.`,context.signal,true,
          Object.freeze({kind:'agent-workflow',owner:sessionId,content:agentStep.preview}));
      } else if (workflow) {
        // An approval belongs to this step alone, not another step, a future
        // run, or any agent, workspace, or attachment permission.
        // The filter or condition uses a user-configured fixed literal. Show its exact
        // approved value, not the text being filtered or any raw result.
        const literalDetail = tool.name === 'Workflow.filterLines' || tool.name === 'Workflow.containsLiteral'
          ? ` Matching literal: ${JSON.stringify((input as { literal: string }).literal)}.` : '';
        const repeatDetail = tool.name === 'Workflow.appendRepeatCopy'
          ? ` Copy ${(input as { copy: number }).copy} of ${(input as { totalCopies: number }).totalCopies}.` : '';
        // Review and Split show their already frozen
        // local text in the current prompt. It is not an audit payload or a
        // model observation, and no approval is remembered.
        if (tool.name === 'Workflow.reviewText' || tool.name === 'Workflow.splitFirstLine') {
          const reviewPreview = Object.freeze({kind:tool.name === 'Workflow.reviewText' ? 'workflow-review' as const : 'workflow-split' as const,content:(input as {text:string}).text});
          isGranted = await permissionManager.checkPermission(tool.name, workflow.permission,
            `${workflow.action}.${literalDetail}${repeatDetail} No text is sent to a model.`, context.signal, true, reviewPreview);
        } else {
          isGranted = await permissionManager.checkPermission(tool.name, workflow.permission,
            `${workflow.action}.${literalDetail}${repeatDetail} No text is sent to a model.`, context.signal, true);
        }
      } else {
        isGranted = await this.checkPermissionsSafe(tool, input, context.signal, permissionScope, workspaceDestination, utility?.json);
      }
      if (context.signal.aborted) throw new Error(cancelled.error);
      if(agentStepChanged())throw Error(workflowPresetStopped);
      if (attachment && (attachment !== findAttachment(input, context)
        || attachmentDestination !== attachmentRecipient(context))) throw new Error('Attachment access changed. Select it again.');
      if (noteChanged()) throw new Error(memoryNoteUnavailable);
      if (workspaceChanged()) throw new Error('Workspace selection or model destination changed. Request access again.');
      if(outputChanged())throw Error('Output folder, run or model destination changed. Request access again.');
      if (!isGranted) {
        exactStepNotGranted=!!workflow&&!!agentStep&&!agentStepChanged();
        throw new PermissionDeniedError(`Permission denied for ${tool.name}`);
      }
    } catch (e: any) {
      if (literalSearch) retireWorkspaceLiteralSearch(literalSearch);
      await auditService.writeLog({
        session_id: sessionId,
        event_type: 'tool_execution_end',
        actor,
        tool_name: tool.name,
        success: false,
        details: { reason: context.signal.aborted ? 'cancelled' : 'permission_not_granted' },
      });
      if(context.signal.aborted)return cancelled;
      const failed:ToolResult={
        success:false,output:null,error:e.message,
        errorCode:e instanceof PermissionDeniedError?'permission_denied':undefined,duration_ms:0,
      };
      if(exactStepNotGranted&&agentStep&&!agentStepChanged()){
        Object.freeze(failed);workflowDenials.set(failed,agentStep);
      }
      return failed;
    }

    const startTime = Date.now();
    try {
      const result = literalSearch
        ? await readApprovedWorkspaceLiteralLines(literalSearch,context)
        : lineRead
        ? await readApprovedWorkspaceLines(lineRead,context)
        : note && noteRecipient
          ? readApprovedMemoryNote(note, input, context, noteRecipient)
        : attachment && attachmentDestination
          ? await readApprovedAttachment(attachment,input,context,attachmentDestination,
              isHtmlAttachment(attachment) ? text => permissionManager.checkPermission(
                tool.name,'attachment:html-transfer',
                `send only the extracted text shown below from “${attachment.name}” to ${attachmentDestination}. This is a lexical extraction, not browser rendering; the text may include content hidden by styling. It may appear in this session’s transcript. ${LOOPBACK_READ_DISCLOSURE} Allow once only.`,
                context.signal,true,{kind:'attachment',content:text},
              ) : undefined)
          : outputFolder&&proposal&&outputScope
            ? await commitNewText(outputFolder,proposal,outputScope)
            : await tool.execute(input, context);
      const duration_ms = Date.now() - startTime;

      await auditService.writeLog({
        session_id: sessionId,
        event_type: 'tool_execution_end',
        actor,
        tool_name: tool.name,
        success: result.success,
        details: { duration_ms },
      });

      // The audit write above can yield to a cancel, disconnect, or folder
      // replacement. Recheck grants immediately before handing any output back
      // to the model, not just before the File read.
      if (context.signal.aborted) return cancelled;
      if(agentStepChanged())return {success:false,output:null,error:workflowPresetStopped,duration_ms};
      if (noteChanged()) {
        return { success:false, output:null, error:memoryNoteUnavailable, duration_ms };
      }
      if (workspaceChanged()) {
        return { success: false, output: null, error: 'Workspace selection or model destination changed. Request access again.', duration_ms };
      }
      if (outputChanged()) {
        return { success: false, output: null, error: 'Output folder, run or model destination changed. Check the selected folder for any already confirmed file.', duration_ms };
      }
      if (attachment && (attachment !== findAttachment(input, context)
        || attachmentDestination !== attachmentRecipient(context))) {
        return { success: false, output: null, error: 'Attachment access changed. Select it again.', duration_ms };
      }
      return { ...result, duration_ms };
    } catch (e: any) {
      const duration_ms = Date.now() - startTime;
      await auditService.writeLog({
        session_id: sessionId,
        event_type: 'tool_execution_end',
        actor,
        tool_name: tool.name,
        success: false,
        details: { duration_ms },
      });
      return { success: false, output: null, error: e.message, duration_ms };
    }
    }finally{outputApproval?.dispose();}
  }
}

export const globalRegistry = new ToolRegistry();
