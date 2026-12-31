/**
 * Agent with Configurable Parameters
 * Task 11: Uses AgentConfigService instead of hardcoded values
 */

import { ToolRegistry, globalRegistry } from '../tools/registry';
import {SelectedMcpTool,SelectedPluginTool,selectedPluginName,selectedPluginStopped,selectedPluginDenied,SelectedDocumentTool,selectedDocumentName,selectedDocumentStopped,selectedDocumentDenied,selectedDocumentTransferDenied,selectedMcpUnavailable,selectedMcpStopped,selectedMcpDenied,selectedMcpTransferDenied} from './agentSelectedMcpTool';
import {requestsSelectedMcp,attachSelectedMcpExecution,selectedMcpContextCurrent,proposeSelectedMcp,formatSelectedMcpResult} from './agentSelectedMcp';
import {RunAgentPresetTool,workflowPresetUnavailable,workflowPresetStopped} from './agentWorkflowPresetTool';
import {attachAgentPresetExecution,agentPresetContextCurrent,proposeAgentPreset,formatAgentPresetResult,formatAgentPresetDenial,requestsAgentWorkflowPreset} from './agentWorkflowPreset';
import { ToolContext, ToolResult } from '../tools/types';
import { buildSystemPrompt } from './prompts/system';
import { WorkingMemory } from './memory/working';
import { VectorMemory } from './memory/vector';
import { AgentEvent, type Tool } from './types';
import { agentConfigService } from './AgentConfigService';
import { parseReactStepWithProtocol, type ParsedReactStep } from './reactStep';
import { protocolRepairDisposition, protocolRepairInstruction, successfulObservationNotice } from './protocolRepair';
import { checkReport, reportMessages, utilityReport, type ReportValue } from './utilityReport';
import { answerDirectScalar, directArithmeticScalar } from './directScalar';
import { checkNoteDigitsReport, noteDigitsMessages, noteDigitsMismatch, noteDigitsReport, noteDigitsUnavailable, requestedLocalNoteDigitsField, verifiedLocalNoteDigits, type NoteDigitsReport } from './noteDigitsReport';
import { captureWorkspaceObservationCheck, getWorkspace, workspaceLineRecipient, workspaceObservationUnavailable, workspaceTools, FindWorkspaceLiteralLinesTool, prepareWorkspaceLiteralSearch,
  workspaceLiteralSearchCurrent, workspaceLiteralSearchInvalid, workspaceLiteralSearchOverflow, workspaceLiteralSearchFailure } from '../tools/workspace';
import { requestedWorkspaceLiteralCount, matchesWorkspaceLiteralCountInput, workspaceLiteralCountReport, workspaceLiteralCountMessages, checkWorkspaceLiteralCountResponse,
  workspaceLiteralCountUnavailable, workspaceLiteralCountRecipientRequired, workspaceLiteralCountProposalMismatch, workspaceLiteralCountMismatch, workspaceLiteralCountAbstained, WORKSPACE_LITERAL_COUNT_WIRE_LIMIT, type WorkspaceLiteralCountReport } from './workspaceLiteralCount';
import { requestedWorkspaceIntegerPath, matchesWorkspaceIntegerInput, workspaceIntegerReport, workspaceIntegerMessages, checkWorkspaceIntegerResponse,
  workspaceIntegerUnavailable, workspaceIntegerRecipientRequired, workspaceIntegerMismatch, workspaceIntegerAbstained, WORKSPACE_INTEGER_WIRE_LIMIT, type WorkspaceIntegerReport } from './workspaceIntegerReport';
import { requestedHtmlVerbatimFile, htmlVerbatimReport, htmlVerbatimMessages, textVerbatimMessages, checkHtmlVerbatimReport,
  htmlVerbatimUnavailable, htmlVerbatimMismatch, requestedTextVerbatimFile, textVerbatimReport,
  textVerbatimUnavailable, textVerbatimMismatch, requestsUnavailableJsonVerbatim, jsonVerbatimUnavailable, MAX_HTML_VERBATIM_WIRE_BYTES, type HtmlVerbatimReport } from './htmlVerbatimReport';
import { prepareUtilityInput } from '../tools/utilityInput';
import { literalUtilityArguments, namedUtility, namedUtilityPrompt, sameLiteralArgs } from './namedUtility';
import { formatClosedReviewedResult, reviewedResultUnavailable, parseReviewedUtilityInput, requireUtilityInputReviewTool, suggestUtilityInput, utilityInputDisagreed, utilityInputReviewerId, utilityInputReviewFailed, utilityInputReviewUnavailable } from './utilityInputReview';
import { pureCallKey } from './pureObservation';
import { PRIOR_CONVERSATION_NOTICE, type PriorConversationMessage } from './sessionHistory';
import { activeAttachmentFiles, attachmentLocalRequired, attachmentRecipient, attachmentScopeCurrent,
  attachmentUnavailable, attachmentMarkupUnsupported, attachmentTransferDenied, ReadAttachmentTool, requestsAttachmentRead,
  findAttachment, isHtmlAttachment } from '../tools/attachments';
import { conflictingPrivateSelection, activeMemoryNote, memoryNoteNotRead, memoryNoteRecipient, memoryNoteSelectionRequired, memoryNoteUnavailable, ReadMemoryNoteTool, redactNoteTaskEvent, requestsMemoryNote } from '../tools/memoryNotes';
import { CreateWorkspaceTextTool, getOutputFolder } from '../tools/workspace/output';
import { sandboxConfigService } from '../sandbox/SandboxConfigService';
import { isPrivateFileTool, redactPrivateFileTaskEvent } from './privateFileActivity';

export interface ReActStep {
  thought: string;
  action?: string;
  actionInput?: any;
  finalAnswer?: string;
  observation?: string;
  error?: string;
}

export class Agent {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private provider: { chat: (...args: any[]) => any };
  private registry: ToolRegistry;
  private memory: WorkingMemory;
  private vectorMemory: VectorMemory | null;
  private onEvent: (event: AgentEvent) => void;
  private _abortCtrl: { controller: AbortController; signal: AbortSignal } | null = null;
  private sessionId: string = '';
  private attachmentScopeActive = false;
  private noteScopeActive = false;
  private fileScopeActive = false;
  private workspaceObservationCheck?: () => void;

  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    provider: { chat: (...args: any[]) => any },
    registry: ToolRegistry = globalRegistry,
    vectorMemory: VectorMemory | null = null,
    onEvent: (event: AgentEvent) => void = () => {}
  ) {
    this.provider = provider;
    this.registry = registry;
    this.memory = new WorkingMemory();
    this.vectorMemory = vectorMemory;
    this.onEvent = onEvent;
  }

  /**
   * Run the ReAct loop.
   */
  async run(
    task: string, context: Partial<ToolContext> = {}, history: readonly PriorConversationMessage[] = [],
    objective: string = task, utilityInputReview?: Tool,
  ): Promise<string> {
    if(context.selectedMcpRun||requestsSelectedMcp(objective)){
      if(!context.selectedMcpRun||context.agentWorkflowRun||context.attachmentTaskId||context.memoryNoteTaskId||utilityInputReview||this._abortCtrl||
        this.attachmentScopeActive||this.noteScopeActive||this.fileScopeActive)throw Error(selectedMcpUnavailable);
      return this.runReviewedMcp(context,objective);
    }
    if(context.agentWorkflowRun||requestsAgentWorkflowPreset(objective)){
      if(!context.agentWorkflowRun||context.attachmentTaskId||context.memoryNoteTaskId||utilityInputReview||this._abortCtrl||
        this.attachmentScopeActive||this.noteScopeActive||this.fileScopeActive)throw Error(workflowPresetUnavailable);
      return this.runReviewedPreset(context,objective);
    }
    if (context.attachmentTaskId && context.memoryNoteTaskId) throw Error(conflictingPrivateSelection);
    if (this.attachmentScopeActive || this.noteScopeActive || this.fileScopeActive
      || ((context.attachmentTaskId || context.memoryNoteTaskId) && this._abortCtrl)) {
      throw Error('A task with private selection access is already running on this agent.');
    }
    // A new run cannot carry a previous workspace observation. A completed
    // run retains its check until the owner publishes its deferred answer.
    this.workspaceObservationCheck = undefined;
    if (!context.attachmentTaskId && !context.memoryNoteTaskId) {
      try { return await this.runInternal(task,context,history,objective,utilityInputReview); }
      finally {
        // Workspace reads can become private mid-task. Their observations
        // and derived answer must not survive if this Agent is reused.
        if (this.fileScopeActive) {
          this.memory.clear(); this.fileScopeActive=false; this._abortCtrl=null;
        }
      }
    }
    // Both private capabilities use isolated working memory even on failure.
    const isolated = new WorkingMemory();
    this.memory = isolated;
    this.attachmentScopeActive = !!context.attachmentTaskId;
    this.noteScopeActive = !!context.memoryNoteTaskId;
    try { return await this.runInternal(task,context,[],objective); }
    finally { isolated.clear();this.attachmentScopeActive=false;this.noteScopeActive=false;this.fileScopeActive=false;this._abortCtrl=null; }
  }

  // The sole explicit preset action still uses the normal agent's actual
  // provider, registry, permission flow and final event; never another tool,
  // a history example, a model-authored answer or an implicit preset grant.
  private async runReviewedMcp(context:Partial<ToolContext>,objective:string):Promise<string>{
    const run=context.selectedMcpRun!,controller=new AbortController();
    if(!context.signal||!context.sessionId||!context.runId)throw Error(selectedMcpUnavailable);
    const signal=AbortSignal.any([context.signal,run.signal,controller.signal]);
    const exact:ToolContext={sessionId:context.sessionId,runId:context.runId,selectedMcpRun:run,signal,
      workingDirectory:'',onProgress:()=>{}};
    const activeTool=run.selectedTool===selectedPluginName?SelectedPluginTool:run.selectedTool===selectedDocumentName?SelectedDocumentTool:SelectedMcpTool,doc=activeTool===SelectedDocumentTool,plugin=activeTool===SelectedPluginTool;
    const current=()=>!signal.aborted&&selectedMcpContextCurrent(run,exact)&&
      this.registry.getByName(activeTool.name)===activeTool&&this.registry.getAll().includes(activeTool);
    this._abortCtrl={controller,signal};
    try{
      if(!attachSelectedMcpExecution(run,context.signal,signal,objective)||!current())throw Error(selectedMcpUnavailable);
      this.emit({type:'status_change',status:'thinking'});
      if(!current())throw Error(selectedMcpUnavailable);
      const input=await proposeSelectedMcp(this.provider,run,signal);
      if(!current())throw Error(selectedMcpUnavailable);
      this.emit({type:'tool_call',toolName:activeTool.name,input:plugin?{selectedPlugin:true}:doc?{selectedDocument:true}:{selectedMcp:true},iteration:0});
      if(!current())throw Error(selectedMcpUnavailable);
      const result=await this.registry.execute(activeTool.name,input,exact);
      if(!current())throw Error(selectedMcpStopped);
      const observed=result.output,success=result.success,content=formatSelectedMcpResult(result,run);
      this.emit({type:'tool_result',toolName:activeTool.name,output:plugin?(content?'Approved local recipe completed.':'Selected local recipe did not complete.'):doc?(content?'Approved document interpretation completed.':'Selected document task did not complete.'):content?'Approved selected local MCP interpretation completed.':'Selected local MCP task did not complete.',success:!!content,durationMs:result.duration_ms,iteration:0});
      if(!current()||observed!==result.output||success!==result.success||content!==formatSelectedMcpResult(result,run))throw Error(selectedMcpStopped);
      if(!content&&plugin)throw Error(result.error===selectedPluginDenied?selectedPluginDenied:selectedPluginStopped);
      if(!content&&doc)throw Error([selectedDocumentDenied,selectedDocumentTransferDenied].includes(result.error??'')?result.error:selectedDocumentStopped);
      if(!content)throw Error([selectedMcpDenied,selectedMcpTransferDenied,
        'The selected MCP call completed but did not return an eligible plain-text result. No result was sent to the model.',
        'The selected MCP call completed, but its model transfer preview exceeds the limit. No summary request was sent.'].includes(result.error??'')?result.error:selectedMcpStopped);
      this.emit({type:'final_answer',content,iteration:0});return content;
    }finally{if(this._abortCtrl?.controller===controller)this._abortCtrl=null;}
  }

  private async runReviewedPreset(context:Partial<ToolContext>,objective:string):Promise<string>{
    const run=context.agentWorkflowRun!,controller=new AbortController();
    if(!context.signal||!context.sessionId||!context.runId)throw Error(workflowPresetUnavailable);
    const signal=AbortSignal.any([context.signal,run.signal,controller.signal]);
    const exact:ToolContext={sessionId:context.sessionId,runId:context.runId,agentWorkflowRun:run,signal,
      workingDirectory:'',onProgress:msg=>this.emit({type:'status_change',status:'acting',message:msg})};
    const current=()=>!signal.aborted&&agentPresetContextCurrent(run,exact)&&
      this.registry.getByName(RunAgentPresetTool.name)===RunAgentPresetTool&&this.registry.getAll().includes(RunAgentPresetTool);
    this._abortCtrl={controller,signal};
    try{
      if(!attachAgentPresetExecution(run,context.signal,signal,objective)||!current())throw Error(workflowPresetUnavailable);
      this.emit({type:'status_change',status:'thinking'});
      if(!current())throw Error(workflowPresetUnavailable);
      const input=await proposeAgentPreset(this.provider,run,signal);
      if(!current())throw Error(workflowPresetUnavailable);
      this.emit({type:'tool_call',toolName:RunAgentPresetTool.name,input:{selectedPreset:true},iteration:0});
      if(!current())throw Error(workflowPresetUnavailable);
      const started=performance.now();
      const result=await this.registry.execute(RunAgentPresetTool.name,input,exact);
      if(!current())throw Error(workflowPresetUnavailable);
      const elapsed=performance.now()-started;
      const durationMs=Number.isFinite(elapsed)?Math.max(0,Math.trunc(elapsed)):0;
      // Unknown/copied values never have any of their fields read here.
      const content=formatAgentPresetResult(result,run),denial=formatAgentPresetDenial(result,run);
      this.emit({type:'tool_result',toolName:RunAgentPresetTool.name,output:content?'Approved local preset completed. See the exact conversation result.':'Preset did not complete.',success:!!content,durationMs,iteration:0});
      if(!current()||content!==formatAgentPresetResult(result,run)||denial!==formatAgentPresetDenial(result,run))throw Error(workflowPresetUnavailable);
      if(!content)throw Error(denial??workflowPresetStopped);
      this.emit({type:'final_answer',content,iteration:0});return content;
    }finally{if(this._abortCtrl?.controller===controller)this._abortCtrl=null;}
  }

  private async runInternal(task:string, context:Partial<ToolContext>,
    history:readonly PriorConversationMessage[], objective:string, utilityInputReview?: Tool):Promise<string> {
    this.sessionId = context.sessionId || `session_${Date.now()}`;
    const config = agentConfigService.getConfig(this.sessionId);
    const maxIterations = config.maxIterations;

    const externalSignal: AbortSignal | undefined = context.signal;
    const internalCtrl = new AbortController();
    const activeSignal = externalSignal ? AbortSignal.any([externalSignal, internalCtrl.signal]) : internalCtrl.signal;

    // Use configurable working directory from sandbox config
    const toolContext: ToolContext = {
      sessionId: this.sessionId,
      runId: context.runId,
      attachmentTaskId: context.attachmentTaskId,
      memoryNoteTaskId: context.memoryNoteTaskId,
      memoryNoteLookup: requestedLocalNoteDigitsField(objective) ? true : undefined,
      attachmentDestination: context.attachmentDestination,
      workspaceDestination: context.workspaceDestination,
      workingDirectory: context.workingDirectory || sandboxConfigService.getWorkingDirectory(this.sessionId),
      onProgress: (msg) =>
        this.emit({ type: 'status_change', status: 'acting', message: msg }),
      signal: activeSignal,
    };

    // Explicit closed matching-line count: keep the same one-time selected
    // File capability. Prepare the frozen input/recipient before any model
    // request, never use preparation as permission to read the File.
    const countRequest=requestedWorkspaceLiteralCount(objective);
    let countReceipt:ReturnType<typeof prepareWorkspaceLiteralSearch>=undefined;
    if(countRequest){
      if(toolContext.attachmentTaskId||toolContext.memoryNoteTaskId||utilityInputReview||!toolContext.runId)
        throw Error(workspaceLiteralCountRecipientRequired);
      this.fileScopeActive=true;
      this.memory.clear();
      history=[];
      countReceipt=prepareWorkspaceLiteralSearch(countRequest,toolContext);
      if(!countReceipt)throw Error(workspaceLiteralCountUnavailable);
      const exact=countReceipt;
      // The existing literal-search receipt checks exact grant, original File,
      // context/run, captured recipient and signal before/after every boundary.
      this.workspaceObservationCheck=()=>{
        if(!workspaceLiteralSearchCurrent(exact,toolContext)
          ||this.registry.getByName(FindWorkspaceLiteralLinesTool.name)!==FindWorkspaceLiteralLinesTool
          ||!this.registry.getAll().includes(FindWorkspaceLiteralLinesTool))throw Error(workspaceObservationUnavailable);
      };
      this.assertWorkspaceObservationCurrent();
    }

    // A closed JSON transcription request is not an ordinary read. Until
    // the exact JSON report is supported, fail before any provider/tool use.
    if(requestsUnavailableJsonVerbatim(objective))throw Error(jsonVerbatimUnavailable);
    if(!toolContext.attachmentTaskId && requestsAttachmentRead(objective))throw Error(attachmentUnavailable);
    const expectedAttachmentRecipient = toolContext.attachmentTaskId ? attachmentRecipient(toolContext) : undefined;
    if(toolContext.attachmentTaskId && !expectedAttachmentRecipient)throw Error(attachmentLocalRequired);
    const htmlVerbatimName=requestedHtmlVerbatimFile(objective), textVerbatimName=requestedTextVerbatimFile(objective);
    const verbatimName=htmlVerbatimName??textVerbatimName;
    const plainVerbatim=!!textVerbatimName;
    const verbatimUnavailable=plainVerbatim?textVerbatimUnavailable:htmlVerbatimUnavailable;
    const verbatimMismatch=plainVerbatim?textVerbatimMismatch:htmlVerbatimMismatch;
    const selectedVerbatim=verbatimName?activeAttachmentFiles(toolContext):[];
    const verbatimFile=verbatimName&&selectedVerbatim.length===1&&selectedVerbatim[0].name===verbatimName&&
      (plainVerbatim?!isHtmlAttachment(selectedVerbatim[0]):isHtmlAttachment(selectedVerbatim[0])&&selectedVerbatim[0].type==='text/html')?selectedVerbatim[0]:undefined;
    if(verbatimName&&!verbatimFile)throw Error(verbatimUnavailable);
    const checkAttachmentScope = () => {
      if(toolContext.attachmentTaskId && (!attachmentScopeCurrent(toolContext)
        || attachmentRecipient(toolContext)!==expectedAttachmentRecipient)) {
        this._abortCtrl=null;
        throw Error(attachmentUnavailable);
      }
      if(verbatimFile&&(activeAttachmentFiles(toolContext).length!==1||
          activeAttachmentFiles(toolContext)[0]!==verbatimFile)){
        this._abortCtrl=null;
        throw Error(attachmentUnavailable);
      }
    };
    checkAttachmentScope();
    const workspaceIntegerPath = !toolContext.attachmentTaskId && !toolContext.memoryNoteTaskId
      ? requestedWorkspaceIntegerPath(objective) : undefined;
    const workspaceIntegerSelectionId = workspaceIntegerPath ? getWorkspace(toolContext.sessionId)?.id : undefined;
    if (workspaceIntegerPath && (!workspaceIntegerSelectionId ||
      !getWorkspace(toolContext.sessionId)?.files.has(workspaceIntegerPath))) throw Error(workspaceIntegerUnavailable);
    // Explicit note requests may not fall through to unrelated ordinary tools
    // when the composer did not bind a selected note for this task.
    if (!toolContext.memoryNoteTaskId && requestsMemoryNote(objective)) throw Error(memoryNoteSelectionRequired);
    // Recheck the exact static tool captured by the runner before its
    // availability check. Reject substitution before either model request.
    if(utilityInputReview&&requireUtilityInputReviewTool(objective,this.registry.getAll(),name=>this.registry.getByName(name))!==utilityInputReview)
      throw Error(utilityInputReviewUnavailable);
    this._abortCtrl = { controller: internalCtrl, signal: activeSignal };

    this.emit({ type: 'status_change', status: 'thinking' });
    this.memory.add({ role: 'user', content: task });
    // Stay in the normal agent and review lifecycle, but do not expose tools
    // for a closed, self-contained numeric-only question. Never apply this
    // path when the user selected private attachments or a note.
    const directType = !countRequest && !utilityInputReview && !toolContext.attachmentTaskId && !toolContext.memoryNoteTaskId
      ? directArithmeticScalar(objective) : undefined;
    if (directType) {
      try {
        const answer=await answerDirectScalar(this.provider,objective,directType,activeSignal,maxIterations,
          ()=>this.emit({type:'self_correction',originalError:'Unverified numeric format discarded.'}));
        activeSignal.throwIfAborted();
        this.emit({type:'final_answer',content:answer,iteration:0});
        this.memory.add({role:'assistant',content:answer});
        return answer;
      } finally { this._abortCtrl=null; }
    }

    // Retrieve relevant memories
    let memories: any[] = [];
    if (this.vectorMemory && !countRequest && !utilityInputReview && !toolContext.attachmentTaskId && !toolContext.memoryNoteTaskId) {
      try {
        memories = await this.vectorMemory.retrieve(task, 5);
      } catch {
        /* ignore */
      }
    }

    const available = this.registry.getAll().filter(tool =>
      tool!==RunAgentPresetTool && tool!==SelectedMcpTool && tool!==SelectedDocumentTool && tool!==SelectedPluginTool && (tool !== ReadAttachmentTool || activeAttachmentFiles(toolContext).length > 0)
      && (tool !== ReadMemoryNoteTool || !!activeMemoryNote(toolContext))
      && (tool !== CreateWorkspaceTextTool || (!!toolContext.runId && !!getOutputFolder(this.sessionId)))
      && (!workspaceTools.includes(tool) || !!getWorkspace(this.sessionId))
      && (tool !== FindWorkspaceLiteralLinesTool || (!!toolContext.runId && !toolContext.attachmentTaskId && !toolContext.memoryNoteTaskId)));
    const byName = new Map(available.map(tool => [tool.name, tool]));
    // The runner supplies the real user objective separately from UI boilerplate.
    // Only a leading, unquoted imperative naming an available tool qualifies.
    // This helps the model propose a step; it never grants permission or supplies arguments.
    const explicitName = /^\s*(?:please[ \t]+)?(?:use|call|run)[ \t]+([A-Za-z][\w.-]*)(?=[ \t]+(?:on|with|to|for)\b)/i.exec(objective)?.[1];
    // Explicit attachment asks the model to propose the note read first, not
    // to automatically retrieve any text; the registry still requires approval.
    let firstTool = toolContext.memoryNoteTaskId ? byName.get(ReadMemoryNoteTool.name)
      : verbatimFile ? byName.get(ReadAttachmentTool.name)
      : explicitName ? byName.get(explicitName) : undefined;
    if(countRequest&&firstTool!==FindWorkspaceLiteralLinesTool)throw Error(workspaceLiteralCountUnavailable);
    if(verbatimFile&&firstTool!==ReadAttachmentTool)throw Error(verbatimUnavailable);
    if(workspaceIntegerPath&&(!firstTool||firstTool.name!=='Workspace.readText'||!workspaceTools.includes(firstTool))){
      // This preflight can finish before fileScopeActive takes ownership of
      // cleanup. Clear only the controller installed by this exact run.
      if(this._abortCtrl?.controller===internalCtrl)this._abortCtrl=null;
      throw Error(workspaceIntegerUnavailable);
    }
    // A complete literal JSON argument object is a precise request, not model-
    // inferred data. Clearly malformed explicit JSON fails before any provider/tool request.
    let literalArgs: ReturnType<typeof literalUtilityArguments>;
    try { literalArgs = literalUtilityArguments(firstTool, objective); }
    catch (error) { this._abortCtrl = null; throw error; }
    // Only the typed runner can opt in from an explicit team request on
    // checked local Ollama. Private selected-file/note tasks stay excluded.
    const reviewTool=utilityInputReview;
    const reviewToolCurrent=()=>!reviewTool||(firstTool===reviewTool
      &&this.registry.getAll().includes(reviewTool)&&this.registry.getByName(reviewTool.name)===reviewTool);
    if(!reviewToolCurrent()){
      this._abortCtrl=null;throw Error(utilityInputReviewUnavailable);
    }
    let reviewedInput:Awaited<ReturnType<typeof suggestUtilityInput>>|undefined;
    if(reviewTool){
      try{
        this.emit({type:'orchestrator_event',eventType:'sub_agent_spawned',agentId:utilityInputReviewerId,
          task:'Suggesting arguments for the named utility; no tool access'});
        activeSignal.throwIfAborted();
        if(!reviewToolCurrent())throw Error(utilityInputReviewUnavailable);
        reviewedInput=await suggestUtilityInput(this.provider,reviewTool,objective,activeSignal,literalArgs);
        activeSignal.throwIfAborted();
        if(!reviewToolCurrent())throw Error(utilityInputReviewFailed);
        this.emit({type:'orchestrator_event',eventType:'sub_agent_completed',agentId:utilityInputReviewerId,
          task:'Input suggestion received; primary agreement and approval still required'});
        activeSignal.throwIfAborted();
      }catch{
        this._abortCtrl=null;
        activeSignal.throwIfAborted();
        this.emit({type:'orchestrator_event',eventType:'sub_agent_failed',agentId:utilityInputReviewerId,
          task:'No usable input suggestion; no tool ran'});
        throw Error(utilityInputReviewFailed);
      }
    }
    const systemPrompt = buildSystemPrompt(available, memories, null);
    const firstPrompt = firstTool ? buildSystemPrompt([firstTool], memories, null) +
      (toolContext.memoryNoteTaskId ? '\nThe user selected a private note. Ask for its read permission first by returning two lines: Action: '
        : '\nThe user named the first tool. To request it, return two lines: Action: ') + firstTool.name +
      ' and Action Input: followed by a JSON object matching its schema. Copy only the requested data, not the instructions, into its arguments. Do not invent missing arguments. The application requests approval and supplies the result.' : undefined;
    let report: ReportValue | undefined;
    let noteReport: NoteDigitsReport | undefined;
    let verbatimReport:HtmlVerbatimReport|undefined;
    let integerReport:WorkspaceIntegerReport|undefined;
    let literalCountReport:WorkspaceLiteralCountReport|undefined;
    let approvedNoteRecipient: string | undefined;
    let consecutiveFailures = 0;
    let rejectedSteps = 0;
    let pendingRepair: string | undefined;
    let repairRequiresAction = false;
    let lastSuccess = false;
    let lastPureKey: string | undefined;
    let duplicateWarned = false;
    const maxProtocolRepairs = 2;

    for (let iteration = 0; iteration < maxIterations; iteration++) {
      if (activeSignal.aborted) {
        this.emit({ type: 'error', message: 'Agent aborted by user' });
        this._abortCtrl = null;
        return 'Agent execution was aborted.';
      }
      if(reviewedInput&&!reviewToolCurrent()){
        this._abortCtrl=null;throw Error(utilityInputReviewFailed);
      }
      // Do not replay an approved note observation after its selection ends.
      if (toolContext.memoryNoteTaskId && (!activeMemoryNote(toolContext)
        || (approvedNoteRecipient !== undefined && memoryNoteRecipient(toolContext) !== approvedNoteRecipient))) {
        this._abortCtrl = null;
        throw Error(memoryNoteUnavailable);
      }

      checkAttachmentScope();
      this.assertWorkspaceObservationCurrent();
      this.emit({ type: 'status_change', status: 'thinking', iteration });

      const messages = this.memory.getMessages();
      if (countRequest || namedUtility(firstTool)) {
        // A named utility (or the closed exact-count route) needs the actual
        // user objective, not app-generated tool/workflow boilerplate.
        messages.splice(0,messages.length,{role:'user',content:objective});
      }
      if (pendingRepair) {
        // The invalid model text is never echoed or persisted. Combine the
        // correction with the latest user/observation for chat templates that
        // expect alternating roles.
        const last = messages.at(-1);
        if (last?.role === 'user') {
          messages[messages.length - 1] = { role: 'user', content: last.content + '\n\n' + pendingRepair };
        } else {
          messages.push({ role: 'user', content: pendingRepair });
        }
      }
      const fullMessages = [
        { role: 'system' as const, content: (namedUtility(firstTool) ? namedUtilityPrompt(firstTool,!!history.length) : firstTool ? firstPrompt! : systemPrompt) +
          (history.length ? '\n\n' + PRIOR_CONVERSATION_NOTICE : '') +
          (lastSuccess ? '\n\n'+successfulObservationNotice(repairRequiresAction) : '') +
          (duplicateWarned ? '\nThe last proposal repeated an already successful deterministic calculation with identical inputs. The repeat did not run. Use the existing observation; do not repeat it.' : '') },
        ...history,
        ...messages,
      ];

      checkAttachmentScope();
      this.assertWorkspaceObservationCurrent();
      if(reviewedInput){
        activeSignal.throwIfAborted();
        if(!reviewToolCurrent()){this._abortCtrl=null;throw Error(utilityInputReviewFailed);}
      }
      let responseText = '';
      try {
        const stream = literalCountReport
          ? this.provider.chat(workspaceLiteralCountMessages(literalCountReport),{signal:activeSignal,scalar:'integer'})
          : integerReport
          ? this.provider.chat(workspaceIntegerMessages(integerReport),{signal:activeSignal,scalar:'integer'})
          : verbatimReport
          ? this.provider.chat(plainVerbatim?textVerbatimMessages(verbatimReport):htmlVerbatimMessages(verbatimReport),{signal:activeSignal,...(plainVerbatim?{textVerbatim:true as const}:{htmlVerbatim:true as const})})
          : noteReport
          ? this.provider.chat(noteDigitsMessages(noteReport), { signal: activeSignal, noteDigits: true })
          : report
            ? this.provider.chat(reportMessages(report, objective), { signal: activeSignal, scalar: report.type, ...(report.closed ? {strictScalar:true} : {}) })
            : this.provider.chat(fullMessages, { signal: activeSignal });
        for await (const chunk of stream) {
          if (activeSignal.aborted) break;
          if (chunk.type === 'text' && chunk.text) {
            if (verbatimReport&&responseText.length+chunk.text.length>MAX_HTML_VERBATIM_WIRE_BYTES)throw Error(verbatimMismatch);
            if (noteReport && responseText.length + chunk.text.length > 256) throw Error(noteDigitsMismatch);
            if (report && responseText.length + chunk.text.length > 256) throw Error('The model exceeded the scalar report size limit. No verified final answer was produced.');
            if (integerReport && responseText.length + chunk.text.length > WORKSPACE_INTEGER_WIRE_LIMIT) throw Error(workspaceIntegerMismatch);
            if (literalCountReport && responseText.length+chunk.text.length>WORKSPACE_LITERAL_COUNT_WIRE_LIMIT)throw Error(workspaceLiteralCountMismatch);
            if (countRequest&&!literalCountReport&&responseText.length+chunk.text.length>8192)throw Error(workspaceLiteralCountProposalMismatch);
            responseText += chunk.text;
            // Do not publish unvalidated tool directives or proposed answers.
          }
        }
      } catch (error) {
        this._abortCtrl = null;
        // A provider failure is not an answer. The runner owns terminal events.
        throw error;
      }

      if (activeSignal.aborted) {
        this.emit({ type: 'error', message: 'Agent aborted by user' });
        this._abortCtrl = null;
        return 'Agent execution was aborted.';
      }

      checkAttachmentScope();
      this.assertWorkspaceObservationCurrent();
      if (toolContext.memoryNoteTaskId && (!activeMemoryNote(toolContext)
        || (approvedNoteRecipient !== undefined && memoryNoteRecipient(toolContext) !== approvedNoteRecipient))) {
        this._abortCtrl = null;
        throw Error(memoryNoteUnavailable);
      }
      let step: ParsedReactStep;
      let acceptedActionInputJson:string|undefined;
      let rejectedObservationOnly=false;
      let verifiedVerbatimFinal=false;
      let verifiedCountFinal=false;
      if(literalCountReport){
        const verdict=checkWorkspaceLiteralCountResponse(literalCountReport,responseText);
        if(verdict.kind==='finish'){
          step={kind:'final',thought:'',finalAnswer:verdict.answer};
          literalCountReport=undefined;
          verifiedCountFinal=true;
        }else{
          if(verdict.kind==='abstain')throw Error(workspaceLiteralCountAbstained);
          if(literalCountReport.retry||iteration+1>=maxIterations)throw Error(workspaceLiteralCountMismatch);
          literalCountReport.retry=true;
          this.emit({type:'self_correction',originalError:'Invalid workspace matching-line count discarded.',iteration});
          continue;
        }
      }else if(integerReport){
        const verdict=checkWorkspaceIntegerResponse(integerReport,responseText);
        if(verdict.kind==='finish'){
          step={kind:'final',thought:'',finalAnswer:verdict.answer};
          integerReport=undefined;
        }else{
          if(verdict.kind==='abstain')throw Error(workspaceIntegerAbstained);
          if(integerReport.retry||iteration+1>=maxIterations)throw Error(workspaceIntegerMismatch);
          // No action protocol or new tool is reachable from a report repair.
          // Only reuse the same approved observation at the pinned recipient.
          integerReport.retry=true;
          this.emit({type:'self_correction',originalError:'Invalid workspace integer response discarded.',iteration});
          continue;
        }
      }else if(verbatimReport){
        const actual=checkHtmlVerbatimReport(verbatimReport,responseText);
        if(actual!==undefined){
          step={kind:'final',thought:'',finalAnswer:actual};
          verifiedVerbatimFinal=true;
          verbatimReport=undefined;
        }else{
          if(verbatimReport.retry||iteration+1>=maxIterations)throw Error(verbatimMismatch);
          // One bounded actual repair at the same approved recipient. Never
          // echo the wrong answer, reread the File or substitute our text.
          verbatimReport.retry=true;
          this.emit({type:'self_correction',originalError:plainVerbatim?'Unverified text verbatim report discarded.':'Unverified HTML verbatim report discarded.',iteration});
          continue;
        }
      } else if (noteReport) {
        const actual = checkNoteDigitsReport(noteReport, responseText);
        if (actual !== undefined) {
          step = {kind:'final',thought:'',finalAnswer:actual};
          noteReport = undefined;
        } else {
          if (noteReport.retry || iteration + 1 >= maxIterations) {
            this._abortCtrl = null;
            throw Error(noteDigitsMismatch);
          }
          // One bounded real re-prompt to the same pinned, approved local
          // recipient. Never echo a rejected answer, re-read, or substitute.
          noteReport.retry = true;
          this.emit({type:'self_correction',originalError:'Unverified note report discarded.',iteration});
          continue;
        }
      } else if (report) {
        const verdict = checkReport(report, responseText);
        if (verdict.kind === 'finish') {
          step = {kind:'final',thought:'',finalAnswer:verdict.answer};
          report = undefined;
        } else if (verdict.kind === 'continue') {
          // No task text, tool proposal or consent is inferred from this choice.
          // Restore the original full context on the next ordinary agent step.
          if (!report.retry && iteration + 2 < maxIterations) {
            // A tiny model can misread the old action format as additional work.
            // Ask once for confirmation. A repeated null (or prior repair) is
            // honored, not silently converted to the observed scalar.
            report.retry = 'continuation';
            this.emit({type:'status_change',status:'thinking',message:'Confirming whether the observed result completes the task.',iteration});
          } else {
            report = undefined;
          }
          continue;
        } else {
          if (report.retry || iteration + 1 >= maxIterations) {
            this._abortCtrl = null;
            throw Error('The model did not accurately report the observed tool result. No final answer was produced.');
          }
          report.retry = 'mismatch';
          this.emit({type:'self_correction',originalError:'Unverified model report discarded.',iteration});
          continue;
        }
      } else {
        const parsed = parseReactStepWithProtocol(responseText,reviewedInput!==undefined||countRequest!==undefined);
        acceptedActionInputJson=parsed.acceptedActionInputJson;
        step = parsed.step;
        rejectedObservationOnly = parsed.rejectedObservationOnly;
      }
      if(countRequest&&!verifiedCountFinal){
        // No inferred or normalized replacement arguments. The real model
        // must propose the exact closed JSON, including no duplicate keys.
        if(!countReceipt||step.kind!=='action'||step.action!==FindWorkspaceLiteralLinesTool.name
          ||!matchesWorkspaceLiteralCountInput(countRequest,step.actionInput,acceptedActionInputJson))
          throw Error(workspaceLiteralCountProposalMismatch);
        this.assertWorkspaceObservationCurrent();
        step={...step,actionInput:countReceipt.input};
      }
      const offered = step.kind === 'action' ? byName.get(step.action) : undefined;
      const unavailable = step.kind === 'action' && (!offered || (firstTool !== undefined && firstTool !== offered));
      const preview = step.kind === 'action' && offered && !unavailable
        ? prepareUtilityInput(offered, step.actionInput) : undefined;
      let agreedPrimary:typeof reviewedInput|undefined;
      if(reviewedInput){
        // Independent proposals; no helper response or instructions enter the
        // primary model prompt. Agreement is not permission or execution.
        let checkedPrimary:typeof reviewedInput|undefined;
        try{
          if(reviewTool)checkedPrimary=parseReviewedUtilityInput(reviewTool,acceptedActionInputJson,literalArgs);
        }catch{/* rejected wire data never leaves the current step */}
        if(step.kind!=='action'||offered!==reviewTool||unavailable||!preview||!('input' in preview)
          ||!checkedPrimary||!sameLiteralArgs(reviewedInput,checkedPrimary)
          ||!sameLiteralArgs(checkedPrimary,preview.input)){
          this._abortCtrl=null;throw Error(utilityInputDisagreed);
        }
        agreedPrimary=checkedPrimary;
        step={...step,actionInput:checkedPrimary};
      }else if(reviewTool&&step.kind==='action'){
        this._abortCtrl=null;throw Error('The reviewed utility already ran. This input-review task permits only its single approved action.');
      }
      // The registry validates again and binds a frozen snapshot to actual consent.
      // Here malformed proposals are corrected without publishing or prompting for them.
      const literalMismatch = firstTool && literalArgs && preview && 'input' in preview
        && !sameLiteralArgs(literalArgs, preview.input);
      const verbatimInputMismatch=!!verbatimFile&&step.kind==='action'&&offered===ReadAttachmentTool&&
        findAttachment(step.actionInput,toolContext)!==verbatimFile;
      const workspaceIntegerInputMismatch=!!workspaceIntegerPath&&step.kind==='action'&&step.action==='Workspace.readText'
        && !matchesWorkspaceIntegerInput(workspaceIntegerPath,step.actionInput);
      const inputError = workspaceIntegerInputMismatch ? 'Read only the exact named workspace file, from its beginning. No file was read.'
        : preview && 'error' in preview ? preview.error
        : literalMismatch ? 'The proposed arguments differ from the exact JSON supplied in the user objective. Preserve every supplied field and value. The tool did not run.'
        : verbatimInputMismatch ? (plainVerbatim?'Use the exact filename of the single selected text attachment supplied by the user. No file was read.':'Use the exact single selected HTML filename supplied by the user. No file was read.') : undefined;
      if (step.kind === 'invalid' || unavailable || inputError || (repairRequiresAction && step.kind !== 'action')) {
        const disposition = protocolRepairDisposition({
          alreadyRequired: repairRequiresAction, latestSucceeded: lastSuccess, firstToolPending: firstTool !== undefined,
          attemptedAction: step.kind === 'invalid' && step.attemptedAction, rejectedObservationOnly,
          unavailable, inputError: !!inputError,
        });
        repairRequiresAction = disposition.requiresAction;
        if (rejectedSteps >= maxProtocolRepairs || iteration + 1 >= maxIterations) {
          this._abortCtrl = null;
          throw new Error('The model could not produce a valid step. No action or answer from the rejected step was used.');
        }
        rejectedSteps++;
        pendingRepair = 'Protocol correction: The previous response was rejected. ' +
          protocolRepairInstruction(disposition) +
          ' An initial Thought: is optional. Never write an Observation:.' +
          (unavailable ? ' The proposed tool was not offered for this step. Select an exact name and its declared arguments from the current tool list.' : '') +
          (inputError ? ' '+inputError : '');
        this.emit({ type: 'self_correction', originalError: 'Invalid or ambiguous model response; retrying.', iteration });
        continue;
      }
      pendingRepair = undefined;
      repairRequiresAction = false;

      if (step.kind === 'final') {
        if(countRequest&&!verifiedCountFinal)throw Error(workspaceLiteralCountUnavailable);
        if(verbatimFile&&!verifiedVerbatimFinal)throw Error(verbatimUnavailable);
        if (toolContext.memoryNoteTaskId && !approvedNoteRecipient) {
          this._abortCtrl = null;
          throw Error(memoryNoteNotRead);
        }
        if (firstTool) {
          this._abortCtrl = null;
          throw Error('The requested tool (' + firstTool.name + ') did not complete. No result was verified. Check the required inputs and try again.');
        }
        this.emit({ type: 'thought', content: step.thought, iteration });
        checkAttachmentScope();
        this.assertWorkspaceObservationCurrent();
        if(toolContext.memoryNoteTaskId && (!approvedNoteRecipient || !activeMemoryNote(toolContext)
          || memoryNoteRecipient(toolContext)!==approvedNoteRecipient))throw Error(memoryNoteUnavailable);
        this.emit({ type: 'final_answer', content: step.finalAnswer, iteration,
          ...(verifiedVerbatimFinal?(plainVerbatim?{textVerbatimReport:true as const}:{htmlVerbatimReport:true as const}):{}) });
        this.memory.add({ role: 'assistant', content: step.finalAnswer });

        if (this.vectorMemory && !toolContext.attachmentTaskId && !toolContext.memoryNoteTaskId && !this.fileScopeActive) {
          try {
            await this.vectorMemory.storeMemory(
              `Task: ${task}\nAnswer: ${step.finalAnswer}`,
              { sessionId: this.sessionId, timestamp: Date.now() }
            );
          } catch {
            /* ignore */
          }
        }

        this._abortCtrl = null;
        return step.finalAnswer;
      }

      if (step.kind === 'action') {
        let integerWorkspaceCheck:(()=>void)|undefined;
        if(workspaceIntegerPath){
          // The actual provider has now responded, so its recipient is known.
          // Freeze the initial selected grant and that exact local recipient
          // before any synchronous observer can rebind either capability.
          try {
            const recipient=workspaceLineRecipient(toolContext);
            if(!recipient||step.action!=='Workspace.readText')throw Error(workspaceIntegerRecipientRequired);
            const check=captureWorkspaceObservationCheck(toolContext);
            if(!check)throw Error(workspaceObservationUnavailable);
            integerWorkspaceCheck=()=>{
              check();
              if(getWorkspace(toolContext.sessionId)?.id!==workspaceIntegerSelectionId||
                workspaceLineRecipient(toolContext)!==recipient)throw Error(workspaceObservationUnavailable);
            };
            integerWorkspaceCheck();
          } catch(error) {
            if(this._abortCtrl?.controller===internalCtrl)this._abortCtrl=null;
            throw error;
          }
        }
        // Only the exact, closed literal syntax on the reviewed local route is
        // complete after one approved observation. Other requests keep the normal reporter.
        const dispatchInput=step.actionInput;
        const closed = reviewTool && literalArgs && reviewedInput && agreedPrimary
          ? {tool:reviewTool,literal:literalArgs,helper:reviewedInput,primary:agreedPrimary} : undefined;
        const failClosed = ():never => {
          if(this._abortCtrl?.controller===internalCtrl)this._abortCtrl=null;
          throw Error(reviewedResultUnavailable);
        };
        const checkClosed = () => {
          if(!closed)return;
          if(activeSignal.aborted){
            if(this._abortCtrl?.controller===internalCtrl)this._abortCtrl=null;
            activeSignal.throwIfAborted();
          }
          if(this._abortCtrl?.controller!==internalCtrl||!reviewToolCurrent()||offered!==closed.tool
            ||closed.primary!==dispatchInput||![closed.literal,closed.helper,closed.primary].every(Object.isFrozen)
            ||!sameLiteralArgs(closed.literal,closed.helper)||!sameLiteralArgs(closed.literal,closed.primary))failClosed();
        };
        checkClosed();
        const key=pureCallKey(this.registry.getByName?.(step.action),step.actionInput);
        if (key !== undefined && key === lastPureKey) {
          // Reject before emitting a tool call or invoking the permission system.
          // Give the model one opportunity to finish or propose a different action.
          if (duplicateWarned || iteration+1 >= maxIterations) {
            this._abortCtrl=null;
            throw Error('The model repeated a completed calculation and did not finish the task. The duplicate action was not run.');
          }
          duplicateWarned=true;
          this.emit({type:'self_correction', originalError:'Duplicate completed calculation was not run.', iteration});
          continue;
        }
        duplicateWarned=false;
        lastPureKey=undefined;
        lastSuccess=false;
        // The new literal search binds the exact proposed File and frozen
        // input before any tool/status observer can replace the selection.
        const literalSearch = offered === FindWorkspaceLiteralLinesTool
          ? countRequest ? countReceipt : prepareWorkspaceLiteralSearch(step.actionInput, toolContext) : undefined;
        // Mark before the first event, even if the read is later denied. An
        // approved observation can influence every subsequent model step.
        if (isPrivateFileTool(step.action)) this.fileScopeActive = true;
        this.emit({ type: 'thought', content: step.thought, iteration });
        this.emit({
          type: 'tool_call',
          toolName: step.action,
          input: step.actionInput,
          iteration,
        });

        this.emit({ type: 'status_change', status: 'acting' });
        checkClosed();
        if(reviewedInput&&reviewTool){
          activeSignal.throwIfAborted();
          if(!reviewToolCurrent()){
            this._abortCtrl=null;throw Error(utilityInputReviewFailed);
          }
        }
        checkAttachmentScope();
        this.assertWorkspaceObservationCurrent();
        const readsWorkspace = !!offered && workspaceTools.includes(offered);
        // Recheck the pre-event capture, never silently capture a replacement
        // selected by a tool/status observer. The same check owns dispatch.
        integerWorkspaceCheck?.();
        const selectedWorkspaceCheck = readsWorkspace
          ? integerWorkspaceCheck ?? captureWorkspaceObservationCheck(toolContext) : undefined;
        const candidateWorkspaceCheck = literalSearch && selectedWorkspaceCheck
          ? () => {
              selectedWorkspaceCheck();
              if (!workspaceLiteralSearchCurrent(literalSearch, toolContext)) throw Error(workspaceObservationUnavailable);
            }
          : selectedWorkspaceCheck;
        const recipientBeforeRead = step.action === ReadMemoryNoteTool.name ? memoryNoteRecipient(toolContext) : undefined;
        let result: ToolResult;
        try {
          if (offered === FindWorkspaceLiteralLinesTool && (!literalSearch || !candidateWorkspaceCheck)) {
            result = { success: false, output: null, error: workspaceLiteralSearchInvalid, duration_ms: 0 };
          } else {
            if (literalSearch) candidateWorkspaceCheck?.();
            // The same frozen input retrieves the pre-event receipt in the
            // registry; it cannot silently prepare a replacement grant.
            result = await this.registry.execute(step.action, literalSearch?.input ?? step.actionInput, toolContext);
          }
        } catch (e: any) {
          result = { success: false, output: null, error: e.message, duration_ms: 0 };
        }
        if (activeSignal.aborted) {
          if(this._abortCtrl?.controller===internalCtrl)this._abortCtrl=null;
          activeSignal.throwIfAborted();
        }

        checkAttachmentScope();
        // Denial retires this exact literal-search receipt in the registry.
        // No observation or further request can follow a failed selected
        // literal search. Preserve the existing truthful denial branch rather
        // than treating intentional retirement as a lost successful result.
        const countFailed=countRequest!==undefined&&result.success===false;
        if(countFailed)this.workspaceObservationCheck=undefined;
        this.assertWorkspaceObservationCurrent();
        if (result.success && readsWorkspace) {
          if (!candidateWorkspaceCheck) throw Error(workspaceObservationUnavailable);
          candidateWorkspaceCheck();
          if (literalSearch && this.workspaceObservationCheck) {
            const prior = this.workspaceObservationCheck;
            this.workspaceObservationCheck = () => { prior(); candidateWorkspaceCheck(); };
          } else this.workspaceObservationCheck ??= candidateWorkspaceCheck;
        }
        if (result.success && step.action === ReadMemoryNoteTool.name) {
          if (!recipientBeforeRead || memoryNoteRecipient(toolContext) !== recipientBeforeRead || !activeMemoryNote(toolContext)) {
            this._abortCtrl = null;
            throw Error(memoryNoteUnavailable);
          }
          approvedNoteRecipient = recipientBeforeRead;
        }

        // Capture the actual scalar before notifying synchronous result observers.
        // Never turn a failed registry response, changed output, or retired run into a final.
        checkClosed();
        const observedSuccess=result.success;
        if(closed && typeof observedSuccess!=='boolean')failClosed();
        const observed=closed && observedSuccess===true ? result.output : undefined;
        let localAnswer:string|undefined;
        if(closed && observedSuccess===true){
          try {localAnswer=formatClosedReviewedResult(closed.tool,closed.primary,observed);}
          catch {failClosed();}
        }
        // Bind the authentic frozen metadata before synchronous result
        // observers. The later report can never reread or replace the file.
        if(countRequest&&typeof result.success!=='boolean')throw Error(workspaceLiteralCountUnavailable);
        const countOutput=countRequest&&result.success?result.output:undefined;
        const nextCountReport=countRequest&&result.success ? workspaceLiteralCountReport(countRequest,countOutput):undefined;
        const observation = result.success
          ? typeof result.output === 'string'
            ? result.output
            : JSON.stringify(result.output, null, 2)
          : `Error: ${result.error}`;

        this.emit({
          type: 'tool_result',
          toolName: step.action,
          output: observation,
          success: result.success,
          durationMs: result.duration_ms,
          iteration,
        });

        if(countFailed&&result.success!==false)throw Error(workspaceLiteralCountUnavailable);
        if(nextCountReport){
          this.assertWorkspaceObservationCurrent();
          activeSignal.throwIfAborted();
          if(result.success!==true||result.output!==countOutput)throw Error(workspaceLiteralCountUnavailable);
        }
        if(closed){
          checkClosed();
          if(observedSuccess!==result.success || (observedSuccess&&!Object.is(observed,result.output)))failClosed();
          if(localAnswer!==undefined){
            this.emit({type:'final_answer',content:localAnswer,answerSource:'approved-local-utility-result',iteration});
            if(this._abortCtrl?.controller===internalCtrl)this._abortCtrl=null;
            return localAnswer;
          }
        }
        if (!result.success && step.action === ReadAttachmentTool.name && result.error === attachmentMarkupUnsupported) {
          // Unsupported markup must stop rather than invite a guessed answer
          // or a retry that might treat a failed extraction as data.
          throw Error(attachmentMarkupUnsupported);
        }
        if(verbatimFile&&step.action===ReadAttachmentTool.name&&!result.success&&result.errorCode!=='permission_denied'){
          throw Error(result.error===attachmentUnavailable?attachmentUnavailable:verbatimUnavailable);
        }
        if (!result.success && result.errorCode === 'permission_denied') {
          // The consent decision is an application boundary, not a model
          // observation to reinterpret, retry, or turn into a guess.
          const message = step.action === ReadAttachmentTool.name && result.error === attachmentTransferDenied
            ? `Permission not granted for ${step.action}. Local extraction completed inside Manus, but no extracted text was sent by this tool, and the task was stopped.`
            : `Permission not granted for ${step.action}. The tool did not run, and the task was stopped.`;
          this._abortCtrl = null;
          if (!activeSignal.aborted) this.emit({type: 'error', code: 'permission_denied', message, iteration});
          return message;
        }

        if(reviewedInput&&!result.success){
          this._abortCtrl=null;throw Error('The reviewed utility did not complete. No additional action was run.');
        }
        if (step.action === FindWorkspaceLiteralLinesTool.name && !result.success) {
          // A failed/overflowed/retired literal search is not an empty result
          // and does not authorize a model retry on a replacement file.
          throw Error(result.error === workspaceLiteralSearchOverflow ? workspaceLiteralSearchOverflow : workspaceLiteralSearchFailure);
        }
        if(workspaceIntegerPath&&!result.success)throw Error(workspaceIntegerUnavailable);

        // A revocation triggered during result delivery must not send the
        // approved bytes to another model request or a guessed final.
        checkAttachmentScope();
        this.assertWorkspaceObservationCurrent();
        // Explicit local exact lookup is an app-verified tool-derived result,
        // never a fallback for an incorrect model answer. After the real
        // model proposed this read and one-time permission succeeded, do not
        // send the note back to the model for reporting in this mode.
        if (result.success && step.action === ReadMemoryNoteTool.name && toolContext.memoryNoteLookup) {
          activeSignal.throwIfAborted();
          if (!approvedNoteRecipient || !activeMemoryNote(toolContext)
            || memoryNoteRecipient(toolContext) !== approvedNoteRecipient) {
            this._abortCtrl = null;
            throw Error(memoryNoteUnavailable);
          }
          const localValue = verifiedLocalNoteDigits(objective, result.output);
          if (localValue === undefined) throw Error(noteDigitsUnavailable);
          this.emit({type:'final_answer',content:localValue,answerSource:'verified-note-lookup',iteration});
          this._abortCtrl = null;
          return localValue;
        }

        this.memory.add({
          role: 'assistant',
          content: `Thought: ${step.thought}\nAction: ${step.action}\nAction Input: ${JSON.stringify(step.actionInput)}`,
        });
        this.memory.add({ role: 'user', content: `Observation: ${observation}` });
        if (!result.success && ++consecutiveFailures >= 3) {
          this._abortCtrl = null;
          throw Error('The last three tool attempts failed. The task was stopped without a final answer. Check the tool inputs or available workspace and try again.');
        }
        if (result.success) {
          consecutiveFailures = 0;
          // Opt in only immediately after the explicitly named, supported utility.
          // A JSON null leaves any additional subtasks to the full agent with its normal consent.
          if(verbatimFile&&step.action===ReadAttachmentTool.name){
            checkAttachmentScope();
            verbatimReport=plainVerbatim?textVerbatimReport(verbatimFile.name,result.output):htmlVerbatimReport(verbatimFile.name,result.output);
          }
          if (step.action === ReadMemoryNoteTool.name) {
            // Exact labeled digit lookup receives a tool-free report only
            // after the approved, still-live note read has actually succeeded.
            noteReport = noteDigitsReport(objective, result.output);
          }
          if(workspaceIntegerPath){
            // The normal registry permission and workspace scope checks
            // already succeeded. Reuse only that bounded observation.
            this.assertWorkspaceObservationCurrent();
            integerReport=workspaceIntegerReport(workspaceIntegerPath,result.output);
          }
          if(countRequest){
            this.assertWorkspaceObservationCurrent();
            if(!nextCountReport)throw Error(workspaceLiteralCountUnavailable);
            literalCountReport=nextCountReport;
          }
          report = literalCountReport||noteReport||verbatimReport||integerReport ? undefined : utilityReport(firstTool, result.output, objective);
          firstTool = undefined;
          literalArgs = undefined;
          reviewedInput = undefined;
        }
        lastSuccess=result.success;
        if (result.success) lastPureKey=key;

        if (!result.success) {
          this.emit({
            type: 'self_correction',
            originalError: result.error || 'Unknown error',
            iteration,
          });
        }

        continue;
      }
    }

    this._abortCtrl = null;
    // Exhaustion is not a model answer. The outer runner emits exactly one error.
    // Do not dump raw observations or stale working memory in a synthetic final.
    throw Error(verbatimFile?verbatimMismatch:'The agent reached its step limit without completing the task. No final answer was produced.');
  }

  /** Signal the internal AbortController to cancel the running loop. */
  abort() {
    this._abortCtrl?.controller.abort();
  }

  /** Recheck the approved scope at the real provider and deferred final
   * publication boundaries. This does not recall bytes already transmitted. */
  assertWorkspaceObservationCurrent(): void {
    this.workspaceObservationCheck?.();
  }

  /** Only the current run's capability may stop a pending consent prompt. */
  ownsActiveSignal(signal: AbortSignal) {
    return !signal.aborted && this._abortCtrl?.signal === signal;
  }

  private emit(event: AgentEvent) {
    this.onEvent(this.noteScopeActive ? redactNoteTaskEvent(event) :
      (this.attachmentScopeActive || this.fileScopeActive) ? redactPrivateFileTaskEvent(event) : event);
  }

  getMemory(): WorkingMemory {
    return this.memory;
  }

  clearMemory() {
    this.memory.clear();
  }
}
