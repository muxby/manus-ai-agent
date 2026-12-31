import { useEffect, useRef, useCallback } from 'react';
import { listen, agentIPC } from '../lib/tauri';
import { getApiKey } from '../store/useSettingsStore';
import { useTaskQueueStore } from '../store/useTaskQueueStore';
import { useTranscriptStore } from '../store/useTranscriptStore';
import { collectSessionContext, conversationScope, decodeQueuedRun, type SessionHistoryContext } from '../agent-core/sessionHistory';
import { matchingRunningTask } from '../agent-core/queueDispatch';
import { Agent } from '../agent-core/agent';
import {parseSelectedMcp,hasStagedSelectedMcp,bindSelectedMcp,selectedMcpCurrent,revokeSelectedMcp,selectedMcpUnavailable,type SelectedMcpRun} from '../agent-core/agentSelectedMcp';
import {parseAgentWorkflowRequest,hasStagedAgentPreset,bindAgentPreset,agentPresetCurrent,revokeAgentPreset,workflowPresetUnavailable,workflowPresetInvalid,type AgentWorkflowRun} from '../agent-core/agentWorkflowPreset';
import { ProviderFactory } from '../agent-core/os';
import { answerTextOnly, decodeTextOnly } from '../agent-core/textOnly';
import { composerAttachmentCount, planAgentTask } from '../agent-core/composerBrief';
import { selectTeam, reviewDraft } from '../agent-core/reviewTeam';
import { requireUtilityInputReviewTool, utilityInputReviewerId } from '../agent-core/utilityInputReview';
import { createRunProvider } from '../agent-core/os/runProvider';
import { globalRegistry } from '../tools/registry';
import { activeAttachmentFiles, attachmentLocalRequired, attachmentMarkupUnsupported, attachmentRecipient, attachmentScopeCurrent, attachmentUnavailable,
  bindAttachmentFiles, releaseAttachmentRun, requestsAttachmentRead } from '../tools/attachments';
import { conflictingPrivateSelection, activeMemoryNote, bindMemoryNote, memoryNoteRecipient, memoryNoteNotRead, memoryNoteSelectionRequired, memoryNoteUnavailable, redactNoteTaskEvent, requestsMemoryNote } from '../tools/memoryNotes';
import { noteDigitsMismatch, noteDigitsUnavailable, requestedLocalNoteDigitsField } from '../agent-core/noteDigitsReport';
import { AgentEvent, ModelConfig, type WorkspaceDestination } from '../agent-core/types';
import { isRunScope, matchesRun, type RunScope } from '../agent-core/runScope';
import { captureOwnedRunStop } from '../agent-core/ownedRunStop';
import { fileActivityError, isPrivateFileTool } from '../agent-core/privateFileActivity';
import { FindWorkspaceLiteralLinesTool, getWorkspace, workspaceObservationUnavailable, workspaceLiteralSearchFailure, workspaceLiteralSearchOverflow } from '../tools/workspace';
import { htmlVerbatimMismatch, htmlVerbatimUnavailable, textVerbatimMismatch, textVerbatimUnavailable, jsonVerbatimUnavailable, requestsUnavailableJsonVerbatim } from '../agent-core/htmlVerbatimReport';
import { requestedWorkspaceLiteralCount, workspaceLiteralCountInvalid, workspaceLiteralCountUnavailable, workspaceLiteralCountRecipientRequired,
  workspaceLiteralCountProposalMismatch, workspaceLiteralCountMismatch, workspaceLiteralCountAbstained } from '../agent-core/workspaceLiteralCount';
import { workspaceIntegerUnavailable, workspaceIntegerRecipientRequired, workspaceIntegerLiteralRequired, workspaceIntegerMismatch, workspaceIntegerAbstained } from '../agent-core/workspaceIntegerReport';
import { useAgentRuntimeStore } from '../store/useAgentRuntimeStore';
import { providerRegistry } from '../providers/ProviderRegistry';
import { resolveCloudCredentialEndpoint } from '../providers/cloudCredentialEndpoint';
import { isRuntimeProvider, requireRuntimeProvider } from '../providers/runtimeProviders';
import { checkOllamaAvailability, DEFAULT_OLLAMA_ENDPOINT, providerAccessPoint, resolveOllamaEndpointChoice, selectedOllamaTag } from '../providers/localOllama';
import { apiFeeBasisForAttempt } from '../lib/recordedUsage';
import { reviewedHistory,reviewedHistoryUnavailable,type ReviewedHistoryLease,type ReviewedRunState } from '../agent-core/memory/reviewedHistory';
import { savedReviewedRecipient } from '../agent-core/memory/reviewedHistorySources';

type ProviderId = ModelConfig['provider'];

interface PersistedSettingsState {
  modelConfig?: Partial<ModelConfig> & { provider?: string };
  providerAccessPoints?: Record<string, string>;
  fallbackProviderIds?: string[];
}

const FALLBACK_PROVIDERS: ProviderId[] = [];

function readSettingsState(): PersistedSettingsState {
  try {
    const stored = localStorage.getItem('ai-agent-settings');
    if (stored === null) return {};
    const parsed = JSON.parse(stored);
    if (!parsed?.state || typeof parsed.state !== 'object' || Array.isArray(parsed.state)) throw Error();
    return parsed.state;
  } catch {
    throw Error('Cannot read saved model settings. Choose a supported provider in Settings → AI Models. No provider was contacted.');
  }
}

function loadModelConfig(): ModelConfig {
  const settingsState = readSettingsState();

  if (Object.prototype.hasOwnProperty.call(settingsState, 'modelConfig')) {
    const selected = requireRuntimeProvider(settingsState.modelConfig?.provider);
    const registryDefault = providerRegistry.getDefaultModelConfig();
    const model=selected==='ollama'?settingsState.modelConfig.model:settingsState.modelConfig.model||registryDefault.model;
    if(selected==='ollama'&&!selectedOllamaTag(model))throw Error('Select a valid Ollama model tag in Settings → AI Models. No provider was contacted.');
    return {
      provider: selected,
      model,
      baseUrl: settingsState.modelConfig.baseUrl,
      maxTokens: settingsState.modelConfig.maxTokens || registryDefault.maxTokens,
      temperature: settingsState.modelConfig.temperature ?? registryDefault.temperature,
    };
  }

  const stored = localStorage.getItem('manus-model-config');
  if (stored !== null) {
    let parsed: Partial<ModelConfig>;
    try { parsed = JSON.parse(stored); } catch {
      throw Error('Cannot read legacy model settings. Choose a supported provider in Settings → AI Models. No provider was contacted.');
    }
    // Validate outside the parse catch; never fall through to a default for a saved choice.
    const selected = requireRuntimeProvider(parsed?.provider);
    const model=selected==='ollama'?parsed.model:parsed.model||providerRegistry.getProvider(selected)?.defaultModel||'';
    if(selected==='ollama'&&!selectedOllamaTag(model))throw Error('Select a valid Ollama model tag in Settings → AI Models. No provider was contacted.');
    return {
      provider: selected,
      model,
      baseUrl: parsed.baseUrl,
      maxTokens: parsed.maxTokens || 4096,
      temperature: parsed.temperature ?? 0.7,
    };
  }

  return {
    provider: 'anthropic',
    model: 'claude-3-5-sonnet-20241022',
    maxTokens: 4096,
    temperature: 0.7,
  };
}

function loadFallbackProviderIds(primaryProvider: ProviderId): ProviderId[] {
  const settingsFallbacks = readSettingsState().fallbackProviderIds;
  const providerIds = Array.isArray(settingsFallbacks)
    ? settingsFallbacks
    : FALLBACK_PROVIDERS;

  return Array.from(new Set([primaryProvider, ...providerIds.filter(isRuntimeProvider)]));
}

async function resolveCandidateConfig(providerId: ProviderId, primaryConfig: ModelConfig): Promise<ModelConfig | null> {
  const registryProvider = providerRegistry.getProvider(providerId);
  if (!registryProvider) return null;

  const isPrimary=providerId===primaryConfig.provider;
  const configured=readSettingsState().providerAccessPoints?.[providerId];
  let destination:string|undefined;
  if(providerId==='ollama'){
    const endpoint=resolveOllamaEndpointChoice(configured,isPrimary?primaryConfig.baseUrl:undefined,registryProvider.baseUrl??DEFAULT_OLLAMA_ENDPOINT);
    if(endpoint.ok===false){if(!isPrimary)return null;throw Error(endpoint.message+' No provider was contacted.');}
    destination=endpoint.endpoint;
  }else{
    // The same endpoint guard drives the offline model configuration check.
    destination=resolveCloudCredentialEndpoint(providerId,configured,isPrimary?primaryConfig.baseUrl:undefined,registryProvider.baseUrl);
  }
  const apiKey=providerId==='ollama'?'':await getApiKey(providerId);

  if (providerId !== 'ollama' && !apiKey) {
    return null;
  }

  const model=isPrimary?primaryConfig.model:registryProvider.defaultModel;
  const chosenModel=providerId==='ollama'?selectedOllamaTag(model):model;
  if(providerId==='ollama'&&!chosenModel){if(!isPrimary)return null;throw Error('Select a valid Ollama model tag in Settings → AI Models. No provider was contacted.');}

  return {
    provider: providerId,
    model:chosenModel,
    apiKey,
    baseUrl: destination,
    maxTokens: primaryConfig.maxTokens || 4096,
    temperature: primaryConfig.temperature ?? 0.7,
  };
}

export function useAgentRunner() {
  const agentRef = useRef<Agent | null>(null);
  const acRef = useRef<AbortController | null>(null);
  const scopeRef = useRef<RunScope | null>(null);
  const ownerStopRef = useRef<ReturnType<typeof captureOwnedRunStop> | null>(null);

  const cleanupRun = useCallback(() => {
    acRef.current?.abort();
    agentRef.current?.abort();
    agentRef.current = null;
    acRef.current = null;
    scopeRef.current = null;
    ownerStopRef.current = null;
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    listen('agent:start', async (event: {
      payload: { text: string } & RunScope;
    }) => {
      if (disposed || !isRunScope(event.payload)) return;
      const { text: payload, sessionId, runId } = event.payload;
      const runScope = { runId, sessionId };
      const ownerStop = captureOwnedRunStop(runScope);
      if (ownerStop.requested() || scopeRef.current?.runId === runId ||
        !await agentIPC.isRunning(runId) || disposed || ownerStop.requested()) return;
      // A native abort releases the run lock immediately. Superseded
      // callbacks must never publish terminal events for a newer session.
      cleanupRun();
      const ac = new AbortController();
      acRef.current = ac;
      scopeRef.current = runScope;
      ownerStopRef.current = ownerStop;
      // Exact user Stop synchronously cancels this renderer's provider and
      // pending consent; native RunGate still owns terminal acknowledgement.
      const releaseOwnerStop=ownerStop.subscribe(()=>ac.abort());
      const isCurrent = () => !disposed && acRef.current === ac && !ac.signal.aborted && !ownerStop.requested();
      let delivery = Promise.resolve();
      let noteScopedRun = false;
      let fileScopedRun = false;
      const emitIfCurrent = (event: AgentEvent, beforePublish?: () => void) => {
        if (!isCurrent()) return;
        const entry = { ...(noteScopedRun ? redactNoteTaskEvent(event) : event), timestamp: Date.now() };
        // Finish must not overtake a pending tool/status event for this run.
        const pending = delivery.then(async () => {
          if (isCurrent()) {
            beforePublish?.();
            await agentIPC.emitEvent(runId, entry);
          }
        });
        delivery = pending.catch(() => { /* a terminal publisher reports bridge failures */ });
        return pending;
      };
      let rustAbortUnlisten: (() => void) | undefined;
      let attachmentTaskId: string | undefined;
      let reviewedTaskId:string|undefined,reviewedLease:ReviewedHistoryLease|undefined,reviewedScope:string|undefined;
      let reviewedState:((recipient:string|undefined,eligible:boolean)=>ReviewedRunState)|undefined;
      let presetTaskId:string|undefined,presetRun:AgentWorkflowRun|undefined;
      let selectedMcpTaskId:string|undefined,selectedMcpRun:SelectedMcpRun|undefined;

      try {
        rustAbortUnlisten = await listen('agent:event', (evt) => {
          if (
            matchesRun(runScope, evt.payload) && evt.payload.type === 'error' &&
            evt.payload.message === 'Agent was aborted by user.'
          ) {
            ac.abort();
          }
        });

        // Stop may have arrived while the asynchronous event listener was
        // being registered. Recheck the owned bridge scope before any I/O.
        if (!isCurrent() || !await agentIPC.isRunning(runId) || !isCurrent()) return;
        const queued = decodeQueuedRun(payload);
        if(queued?.reviewedHistoryRequired===true)reviewedTaskId=queued.taskId;
        const queuedIdentity=queued?Object.freeze({id:queued.taskId,sessionId,payload:queued.text,
          historyIsolated:queued.historyIsolated,reviewedHistoryRequired:queued.reviewedHistoryRequired}):undefined;
        const queueItem=queuedIdentity?matchingRunningTask(useTaskQueueStore.getState().tasks,queuedIdentity):undefined;
        const attempt=queueItem?.attempts;
        const assertQueuedChoice=()=>{
          if(queuedIdentity&&(!queueItem||matchingRunningTask(useTaskQueueStore.getState().tasks,queuedIdentity)!==queueItem||
            queueItem.attempts!==attempt))throw Error('The queued task or its history choice no longer matches this session. Please submit it again.');
        };
        assertQueuedChoice();
        noteScopedRun = queueItem?.requiresLocalNote === true;
        const text = queued?.text ?? payload;
        const textOnly = decodeTextOnly(text);
        const plan = textOnly
          ? selectTeam(textOnly.objective, { composerMode: textOnly.reviewMode })
          : planAgentTask(text, queued ? 'verified-composer-queue' : 'direct');
        if (!plan.objective) throw new Error('Enter a task after the team command.');
        const expectedAttachments = queued ? composerAttachmentCount(text) : 0;
        if(expectedAttachments===null || expectedAttachments!==(queueItem?.attachmentCount??0))throw Error(attachmentUnavailable);
        attachmentTaskId = expectedAttachments ? queued?.taskId : undefined;
        if(!textOnly && !attachmentTaskId && requestsAttachmentRead(plan.objective))throw Error(attachmentUnavailable);
        const primaryConfig = loadModelConfig();
        const noteTaskId = queueItem?.requiresLocalNote === true ? queueItem.id : undefined;
        const mcpReference=parseSelectedMcp(plan.objective);
        if(mcpReference){
          selectedMcpTaskId=queued?.taskId;
          if(textOnly||attachmentTaskId||noteTaskId||primaryConfig.provider!=='ollama'||!selectedMcpTaskId||
            !hasStagedSelectedMcp(sessionId,selectedMcpTaskId,mcpReference))throw Error(selectedMcpUnavailable);
        }
        const assertMcpSelection=()=>{
          if(mcpReference&&(selectedMcpRun?!selectedMcpCurrent(selectedMcpRun):!selectedMcpTaskId||!hasStagedSelectedMcp(sessionId,selectedMcpTaskId,mcpReference)))
            throw Error(selectedMcpUnavailable);
        };
        assertMcpSelection();
        const presetRequest=parseAgentWorkflowRequest(plan.objective);
        if(presetRequest){
          presetTaskId=queued?.taskId;
          if(textOnly||attachmentTaskId||noteTaskId||primaryConfig.provider!=='ollama')throw Error(workflowPresetInvalid);
          if(!presetTaskId||!hasStagedAgentPreset(sessionId,presetTaskId,presetRequest))throw Error(workflowPresetUnavailable);
        }
        const assertPresetSelection=()=>{
          if(presetRequest&&(presetRun?!agentPresetCurrent(presetRun):!presetTaskId||!hasStagedAgentPreset(sessionId,presetTaskId,presetRequest)))
            throw Error(workflowPresetUnavailable);
        };
        assertPresetSelection();
        const countRequest=requestedWorkspaceLiteralCount(plan.objective);
        // A closed request cannot silently leave the tools-enabled selected
        // workspace route or ask another provider to infer an answer.
        if(countRequest)fileScopedRun=true;
        if(countRequest&&(textOnly||attachmentTaskId||noteTaskId||primaryConfig.provider!=='ollama'))
          throw Error(workspaceLiteralCountRecipientRequired);
        const countSelection=countRequest?getWorkspace(sessionId):undefined;
        const countFiles=countSelection?.files,countSelectionId=countSelection?.id;
        const countFile=countRequest&&countFiles?Map.prototype.get.call(countFiles,countRequest.path):undefined;
        const assertCountSelection=()=>{
          if(!countRequest)return;
          const unchanged=()=>isCurrent()&&!!countSelection&&!!countSelectionId&&!!countFiles&&!!countFile
            &&getWorkspace(sessionId)===countSelection&&countSelection.id===countSelectionId&&countSelection.files===countFiles
            &&globalRegistry.getByName(FindWorkspaceLiteralLinesTool.name)===FindWorkspaceLiteralLinesTool
            &&globalRegistry.getAll().includes(FindWorkspaceLiteralLinesTool);
          if(!countFiles||!unchanged()||Map.prototype.get.call(countFiles,countRequest.path)!==countFile||!unchanged())
            throw Error(workspaceLiteralCountUnavailable);
        };
        assertCountSelection();
        if (!noteTaskId && ((!textOnly && requestsMemoryNote(plan.objective)) || requestedLocalNoteDigitsField(plan.objective))) {
          throw Error(memoryNoteSelectionRequired);
        }
        if (attachmentTaskId && noteTaskId) throw Error(conflictingPrivateSelection);
        // A queued note task never falls back to cloud or silently loses its
        // explicit selection on reload, revision, cancellation or retry.
        if (noteTaskId && (textOnly || primaryConfig.provider !== 'ollama')) {
          throw Error('A selected memory note requires local Ollama with tools enabled. Submit a new task.');
        }
        const noteReference = noteTaskId ? bindMemoryNote(sessionId, noteTaskId, runId) : undefined;
        if (noteTaskId && !noteReference) throw Error(memoryNoteUnavailable);
        if(attachmentTaskId && (textOnly || primaryConfig.provider!=='ollama'))throw Error(attachmentLocalRequired);
        if(attachmentTaskId && !bindAttachmentFiles(sessionId,attachmentTaskId,runId,expectedAttachments))throw Error(attachmentUnavailable);
        const fileScope={sessionId,runId,attachmentTaskId,signal:ac.signal};
        // In-memory per-run identities only; never store the files or bytes in
        // IPC or history. Even a same-named replacement cannot satisfy a
        // deferred report/final check for the selected original objects.
        const originalAttachmentFiles=attachmentTaskId?activeAttachmentFiles(fileScope):[];
        const exactAttachmentSelection=()=>{
          if(!attachmentTaskId)return true;
          const files=activeAttachmentFiles(fileScope);
          return attachmentScopeCurrent(fileScope)&&originalAttachmentFiles.length===expectedAttachments&&
            files.length===originalAttachmentFiles.length&&files.every((file,index)=>file===originalAttachmentFiles[index]);
        };
        // A bound exact JSON objective is explicitly unavailable. Reject
        // after the original selection is proven, before even checking a
        // provider's availability; finally releases this exact run grant.
        if(attachmentTaskId && !textOnly && requestsUnavailableJsonVerbatim(plan.objective)){
          if(!isCurrent())return;
          if(!exactAttachmentSelection())throw Error(attachmentUnavailable);
          throw Error(jsonVerbatimUnavailable);
        }
        // Check exact current named tool prior to any model traffic,
        // including the local model availability request.
        const utilityInputReview=!mcpReference&&!presetRequest&&!countRequest&&plan.utilityInputReview&&!textOnly&&!attachmentTaskId&&!noteTaskId&&primaryConfig.provider==='ollama'
          ? requireUtilityInputReviewTool(plan.objective,globalRegistry.getAll(),name=>globalRegistry.getByName(name))
          : undefined;
        if(reviewedTaskId){
          if(!queued||queued.historyIsolated!==true||queued.reviewedHistoryRequired!==true||!queueItem||attempt!==1||!textOnly||textOnly.reviewMode||textOnly.omittedAttachments||
            plan.reviewers.length||plan.objective!==textOnly.objective||primaryConfig.provider!=='ollama'||attachmentTaskId||noteTaskId||countRequest||presetRequest||mcpReference||utilityInputReview)
            throw Error(reviewedHistoryUnavailable);
          reviewedState=(recipient,eligible)=>{assertQueuedChoice();const rows=useTranscriptStore.getState().messagesBySession[sessionId];
            const users=rows?.filter(m=>m.taskId===queued.taskId&&m.role==='user'&&m.source==='composer')??[];
            if(!recipient||!rows||users.length!==1||!isCurrent())throw Error(reviewedHistoryUnavailable);
            return {sessionId,taskId:queued.taskId,payload:queued.text,objective:users[0].content,historyIsolated:true,reviewedHistoryRequired:true,runId,attempt:attempt!,recipient,rows,eligible};};
          const prospective=savedReviewedRecipient(localStorage);if(!prospective||!reviewedHistory.preflight(reviewedState(prospective.scope,true)))throw Error(reviewedHistoryUnavailable);
        }
        let checkedLocal: ModelConfig | undefined;
        if (primaryConfig.provider === 'ollama') {
          const local = await resolveCandidateConfig('ollama', primaryConfig);
          if (!local) throw Error('The Ollama provider is not configured.');
          assertQueuedChoice();
          assertCountSelection();assertPresetSelection();assertMcpSelection();
          const availability = await checkOllamaAvailability(local.baseUrl ?? DEFAULT_OLLAMA_ENDPOINT, local.model, ac.signal);
          if (!isCurrent()) return;
          assertQueuedChoice();
          assertCountSelection();assertPresetSelection();assertMcpSelection();
          if (availability.kind !== 'available') {
            // Do not disclose this task to a remote fallback just because
            // the user-selected local endpoint is unavailable.
            throw Error(availability.message+' No other provider was contacted by Manus.');
          }
          checkedLocal = local;
        }
        // Selecting Ollama limits Manus to the configured loopback recipient
        // with no Manus cloud fallback. This is not proof of inference locality
        // inside the Ollama service or its downstream providers.
        const providerOrder: ProviderId[] = primaryConfig.provider === 'ollama'
          ? ['ollama'] : loadFallbackProviderIds(primaryConfig.provider);
        const candidateConfigs = (
          await Promise.all(providerOrder.map((providerId) => providerId === 'ollama' && checkedLocal
            ? checkedLocal : resolveCandidateConfig(providerId, primaryConfig)))
        ).filter((config): config is ModelConfig => Boolean(config));

        if (!isCurrent()) return;
        if(!exactAttachmentSelection())throw Error(attachmentUnavailable);
        if (candidateConfigs.length === 0) {
          await emitIfCurrent({
            type: 'error',
            message: `No runnable model provider found. Add an API key for ${providerOrder.filter((provider) => provider !== 'ollama').join(', ')} or run Ollama locally.`,
            recoverable: true,
            timestamp: Date.now(),
          });
          return;
        }

        await emitIfCurrent({
          type: 'status_change',
          status: 'thinking',
          message: 'Selecting model provider',
          timestamp: Date.now(),
        });

        const candidates = candidateConfigs.map(config => ({
          label: `${config.provider}/${config.model}`,
          create: () => ProviderFactory.create(config),
          prepare: config.provider === 'ollama' && primaryConfig.provider !== 'ollama'
            ? async () => {
                assertQueuedChoice();
                const availability = await checkOllamaAvailability(config.baseUrl ?? DEFAULT_OLLAMA_ENDPOINT, config.model, ac.signal);
                if (availability.kind !== 'available') throw Error(availability.message);
              }
            : undefined,
        }));
        // After a response begins createRunProvider pins that provider for this
        // run, including all follow-up observations. Identify it in consent.
        let attachmentDestination: string | undefined;
        // Ollama tasks have exactly one checked local candidate, so the
        // attachment recipient is known before the first model request.
        let workspaceDestination: WorkspaceDestination | undefined;
        if((attachmentTaskId || noteTaskId || countRequest||presetRequest||mcpReference) && checkedLocal){
          const endpoint=providerAccessPoint(checkedLocal.baseUrl??'','ollama');
          if(endpoint)workspaceDestination={provider:'ollama',model:checkedLocal.model,endpoint};
        }
        if(countRequest&&!workspaceDestination)throw Error(workspaceLiteralCountRecipientRequired);
        if(mcpReference&&selectedMcpTaskId){
          assertMcpSelection();if(!queueItem)throw Error(selectedMcpUnavailable);
          selectedMcpRun=bindSelectedMcp(sessionId,selectedMcpTaskId,runId,mcpReference,ac.signal,()=>isCurrent()?workspaceDestination:undefined,queueItem);
          if(!selectedMcpRun)throw Error(selectedMcpUnavailable);
        }
        if(presetRequest&&presetTaskId){
          assertPresetSelection();if(!queueItem)throw Error(workflowPresetUnavailable);
          presetRun=bindAgentPreset(sessionId,presetTaskId,runId,presetRequest,ac.signal,()=>isCurrent()?workspaceDestination:undefined,queueItem);
          if(!presetRun)throw Error(workflowPresetUnavailable);
        }
        assertCountSelection();
        const liveAttachmentContext={...fileScope,workspaceDestination:()=>isCurrent()?workspaceDestination:undefined};
        const expectedRecipient=attachmentTaskId ? attachmentRecipient(liveAttachmentContext) : undefined;
        if(attachmentTaskId && !expectedRecipient)throw Error(attachmentLocalRequired);
        const assertAttachmentCurrent=()=>{
          if(attachmentTaskId && (!exactAttachmentSelection()
            || attachmentRecipient(liveAttachmentContext)!==expectedRecipient))throw Error(attachmentUnavailable);
        };
        const notePublishScope = {
          sessionId,runId,memoryNoteTaskId:noteTaskId,signal:ac.signal,
          workspaceDestination:()=>isCurrent()?workspaceDestination:undefined,
        };
        const expectedNoteRecipient = noteTaskId ? memoryNoteRecipient(notePublishScope) : undefined;
        if(noteTaskId && !expectedNoteRecipient)throw Error(memoryNoteUnavailable);
        // This local reference belongs only to the current runner instance;
        // stale callbacks cannot pick up the Agent for a newer task.
        let runAgent: Agent | undefined;
        const assertPrivateCurrent=()=>{
          assertQueuedChoice();
          assertCountSelection();assertPresetSelection();assertMcpSelection();
          assertAttachmentCurrent();
          runAgent?.assertWorkspaceObservationCurrent();
          if(noteTaskId && (activeMemoryNote(notePublishScope)?.reference!==noteReference
              || memoryNoteRecipient(notePublishScope)!==expectedNoteRecipient))throw Error(memoryNoteUnavailable);
          if(reviewedLease){if(!reviewedState||!reviewedScope)throw Error(reviewedHistoryUnavailable);reviewedLease.assertCurrent(reviewedState(reviewedScope,true));}
        };
        let usageSequence=0;
        let verifyDigest:SessionHistoryContext['assertDigestCurrent'];
        const provider = createRunProvider(candidates, ac.signal, async (index) => {
          const { provider, model, baseUrl } = candidateConfigs[index];
          try {
            const endpoint = providerAccessPoint(baseUrl ?? '', provider);
            workspaceDestination = endpoint ? {provider, model, endpoint} : undefined;
            // Attachment content goes only to the pinned loopback recipient
            // from Manus. The transport refuses redirects, but the service may
            // forward requests; consent identifies that boundary explicitly.
            attachmentDestination = provider === 'ollama' && workspaceDestination
              ? `${provider}/${model} (${new URL(endpoint).origin})` : undefined;
          } catch {
            // Reject file transfer if the destination is malformed or could
            // disclose credentials. Text outside file tools is unaffected.
            workspaceDestination = undefined;
            attachmentDestination = undefined;
          }
          assertPrivateCurrent();
          await emitIfCurrent({
            type: 'orchestrator_event',
            eventType: 'task_delegated',
            agentId: 'model-fallback',
            task: `Using ${candidates[index].label}`,
            data: { provider, model, attempt: index + 1, totalCandidates: candidates.length,
              apiFeeBasis: apiFeeBasisForAttempt({
                selectedProvider:primaryConfig.provider, attemptProvider:provider,
                configuredEndpoint:baseUrl, validatedEndpoint:workspaceDestination?.endpoint,
                availabilityConfirmed:checkedLocal === candidateConfigs[index],
                onlyCandidate:providerOrder.length === 1 && candidates.length === 1,
              }),
            },
            timestamp: Date.now(),
          });
        }, async (index) => {
          await emitIfCurrent({
            type: 'orchestrator_event',
            eventType: 'sub_agent_failed',
            agentId: 'model-fallback',
            task: candidates[index].label,
            data:{attempt:index+1,totalCandidates:candidates.length},
            timestamp: Date.now(),
          });
        }, assertPrivateCurrent, async (usage,index) => {
          // Exactly one completed provider call, including bounded reviewer
          // or repair requests, belongs to this run. The bridge binds the
          // session/run and the already-pinned provider attempt.
          await emitIfCurrent({type:'token_usage',prompt:usage.prompt,completion:usage.completion,
            total:usage.total,usageSource:usage.source,usageAttempt:index+1,usageSequence:++usageSequence},assertPrivateCurrent);
        },(index,wire)=>{const recipient=conversationScope([candidateConfigs[index]]);
          if(reviewedTaskId){if(!reviewedLease||!reviewedState)throw Error(reviewedHistoryUnavailable);reviewedLease.authorizeDispatch(reviewedState(recipient,true),wire);}
          else verifyDigest?.(useTranscriptStore.getState().messagesBySession,recipient);
        });
        assertQueuedChoice();
        const scope = queued ? conversationScope(candidateConfigs) : undefined;
        // This positive classification belongs to the verified normal composer
        // route, never a selected capability lane (even when it runs a text-only
        // model summary). Do not infer durable recall eligibility from old records.
        const ordinaryLocalChat = !!queued && !!queuedIdentity && !!queueItem && !!scope &&
          candidateConfigs.length === 1 && candidateConfigs[0] === checkedLocal && checkedLocal?.provider === 'ollama' &&
          !attachmentTaskId && !noteTaskId && !countRequest && !presetRequest && !mcpReference &&
          !presetRun && !selectedMcpRun && !plan.reviewers.length && !utilityInputReview;
        // Only this accepted task's inbound automatic history is disabled.
        // Do not even inspect earlier transcript messages for that choice.
        // Its own ordinary final turn may inform later ordinary tasks.
        // The accepted queue badge is the private-note confirmation; do not
        // add a generic status whose message would be redacted by that path.
        let historyContext:SessionHistoryContext;
        if(reviewedTaskId){
          if(!ordinaryLocalChat||!textOnly||!scope||!reviewedState)throw Error(reviewedHistoryUnavailable);reviewedScope=scope;
          reviewedLease=reviewedHistory.bind(reviewedState(scope,true),ac.signal);if(!reviewedLease)throw Error(reviewedHistoryUnavailable);
          historyContext={messages:[...reviewedLease.messages],notice:'Prepared '+reviewedLease.messages.length/2+' reviewed older turn(s) only; no other earlier chat.'};
        }else historyContext = queuedIdentity?.historyIsolated===true
          ? {messages:[],notice:noteTaskId?undefined:'Earlier chat was excluded for this task and its retries. Later ordinary tasks may still use eligible conversation history.'}
          : queued && !attachmentTaskId && !noteTaskId && !countRequest && !presetRequest && !mcpReference ? collectSessionContext(
            useTranscriptStore.getState().messagesBySession, sessionId, queued.taskId, scope, ordinaryLocalChat,
          ) : {messages:[],notice:undefined};
        verifyDigest=historyContext.assertDigestCurrent;
        const history = historyContext.messages;
        if (historyContext.notice) {
          // App-owned, visible run status only. Do not inject this notice
          // into any model prompt or rewrite previous chat records.
          await emitIfCurrent({type:'status_change',status:'thinking',message:historyContext.notice,historyContextNotice:true});
          if (!isCurrent()) return;
        }
        const finalContext = (usedTools: boolean, verifiedSpecialAnswer = false) => ({
          taskId: queued?.taskId,
          // Don't replay even the final summary if it can include tool-derived content.
          conversationScope: usedTools || attachmentTaskId || noteTaskId || countRequest || presetRequest || mcpReference ? undefined : scope,
          digestSource: ordinaryLocalChat && !reviewedTaskId && !usedTools && !fileScopedRun && !verifiedSpecialAnswer ? 'ordinary-chat/v1' as const : undefined,
        });
        if (textOnly) {
          // No Agent, ToolRegistry, workspace context, or tool IPC is reached.
          await emitIfCurrent({type:'status_change', status:'thinking', message:'Text only; tools disabled'});
          const draft = await answerTextOnly(textOnly, plan.objective, provider, ac.signal, history);
          const content = await reviewDraft(plan, draft, provider, ac.signal, emitIfCurrent);
          if(reviewedLease){if(!reviewedState||!reviewedScope)throw Error(reviewedHistoryUnavailable);reviewedLease.assertCurrent(reviewedState(reviewedScope,true));reviewedLease.release();reviewedLease=undefined;}
          await emitIfCurrent({type:'final_answer', content, ...finalContext(false)});
          return;
        }
        let heldNoteRecipient: string | undefined;
        let heldFinal: Extract<AgentEvent, {type: 'final_answer'}> | undefined;
        let heldError: Extract<AgentEvent, {type: 'error'}> | undefined;
        let usedTools = false;
        let usedInputReviewer = false;
        let failedTool: string | undefined;
        const agent = new Agent(provider, globalRegistry, null, (event: AgentEvent) => {
          if (!isCurrent()) return;
          if(event.type==='orchestrator_event'&&event.eventType==='sub_agent_spawned'&&event.agentId===utilityInputReviewerId)
            usedInputReviewer=true;
          if (event.type === 'tool_call' || event.type === 'tool_result') {
            usedTools = true;
            if (isPrivateFileTool(event.toolName)) fileScopedRun = true;
          }
          if (event.type === 'tool_result') {
            if (!event.success) failedTool = event.toolName;
          }
          if (event.type === 'final_answer') {
            // A queue item must not finish until all reviews are finished.
            const final = { ...event, ...finalContext(usedTools, event.answerSource !== undefined || !!event.privateFileTask || !!event.privateNoteTask) };
            if (noteTaskId) heldNoteRecipient = memoryNoteRecipient(notePublishScope);
            heldFinal = final;
          } else if (event.type === 'error') {
            heldError = event;
          } else {
            void emitIfCurrent(event)?.catch(() => { /* bridge failures are handled at the terminal event */ });
          }
        });
        runAgent = agent;
        agentRef.current = agent;
        const primaryTask = noteReference
          ? plan.primaryTask + '\n\nOne memory note was explicitly selected for this task. First request consent using Memory.readNote with the exact opaque reference ID: ' + JSON.stringify(noteReference) + '. Ask for one-time permission via the tool; do not guess the text.'
          : plan.primaryTask;
        assertCountSelection();
        await agent.run(primaryTask, {
          sessionId, runId, signal: ac.signal, attachmentTaskId, memoryNoteTaskId:noteTaskId,agentWorkflowRun:presetRun,selectedMcpRun,
          attachmentDestination: () => isCurrent() ? attachmentDestination : undefined,
          workspaceDestination: () => isCurrent() ? workspaceDestination : undefined,
        }, history, plan.objective, checkedLocal?utilityInputReview:undefined);
        if (!isCurrent()) return;
        if (heldError) {
          await emitIfCurrent(heldError);
          return;
        }
        if (!heldFinal) return;
        const final = heldFinal;
        // The input reviewer occupied the first helper's slot; a panel
        // may still have its second text reviewer, never a third helper.
        const remainingPlan=usedInputReviewer?{...plan,reviewers:plan.reviewers.slice(1)}:plan;
        if (!remainingPlan.reviewers.length || attachmentTaskId || noteTaskId || final.privateFileTask||presetRun||selectedMcpRun) {
          // No helper receives private note or file content. Rebind the exact
          // scope and recipient immediately before deferred bridge publication.
          await emitIfCurrent(final, noteTaskId ? () => {
            assertPrivateCurrent();
            if (!heldNoteRecipient || heldNoteRecipient !== expectedNoteRecipient) throw Error(memoryNoteUnavailable);
          } : attachmentTaskId || final.privateFileTask||presetRun||selectedMcpRun ? assertPrivateCurrent : undefined);
          return;
        }
        // Never send failed/denied tool attempts into another generation
        // that might reframe them as successful.
        const content = failedTool
          ? final.content + '\n\nAt least one '+failedTool+' attempt did not complete; additional review skipped.'
          : await reviewDraft(remainingPlan, final.content, provider, ac.signal,
              emitIfCurrent, usedTools, final.answerSource);
        if (isCurrent()) await emitIfCurrent({...final, content, timestamp: Date.now()});
      } catch (err: any) {
        if (!isCurrent()) return;
        await emitIfCurrent({
          type: 'error',
          message: noteScopedRun
            ? [memoryNoteUnavailable, memoryNoteNotRead, noteDigitsMismatch, noteDigitsUnavailable, conflictingPrivateSelection, workspaceObservationUnavailable].includes(err?.message) ? err.message
              : 'Selected-note task stopped. Select the note again with local Ollama and tools enabled; no later task can reuse its access.'
            : fileScopedRun
              ? [attachmentUnavailable, attachmentLocalRequired, attachmentMarkupUnsupported, workspaceObservationUnavailable, htmlVerbatimMismatch, htmlVerbatimUnavailable, textVerbatimMismatch, textVerbatimUnavailable, jsonVerbatimUnavailable, workspaceIntegerUnavailable, workspaceIntegerRecipientRequired, workspaceIntegerLiteralRequired, workspaceIntegerMismatch, workspaceIntegerAbstained, workspaceLiteralSearchFailure, workspaceLiteralSearchOverflow, workspaceLiteralCountInvalid, workspaceLiteralCountUnavailable, workspaceLiteralCountRecipientRequired, workspaceLiteralCountProposalMismatch, workspaceLiteralCountMismatch, workspaceLiteralCountAbstained].includes(err?.message) ? err.message : fileActivityError
              : err?.message || String(err),
          timestamp: Date.now(),
        });
      } finally {
        reviewedLease?.release();if(reviewedTaskId)reviewedHistory.revokeTask(sessionId,reviewedTaskId);
        releaseOwnerStop();
        rustAbortUnlisten?.();
        if(attachmentTaskId)releaseAttachmentRun(sessionId,attachmentTaskId,runId);
        if(presetTaskId)revokeAgentPreset(presetTaskId);
        if(selectedMcpTaskId)revokeSelectedMcp(selectedMcpTaskId);
        if (acRef.current === ac) cleanupRun();
      }
    }).then((fn) => {
      if (disposed) fn();
      else {
        unlisten = fn;
        useAgentRuntimeStore.setState({ ready: true });
      }
    }).catch(() => {
      if (!disposed) useAgentRuntimeStore.setState({ ready: false });
    });

    return () => {
      disposed = true;
      useAgentRuntimeStore.setState({ ready: false });
      cleanupRun();
      if (unlisten) unlisten();
    };
  }, [cleanupRun]);

  const canStopForPermission = useCallback((signal?: AbortSignal) =>
    Boolean(signal && !signal.aborted && acRef.current && !acRef.current.signal.aborted &&
      (signal === acRef.current.signal || agentRef.current?.ownsActiveSignal(signal))), []);

  const stopForPermission = useCallback((signal?: AbortSignal) => {
    if (!canStopForPermission(signal)) return;
    // Cancel the exact pending run before asking IPC to release its lock.
    // The signal dismisses the prompt and resolves consent as not granted.
    const scope = scopeRef.current;
    if (!scope) return;
    const reportFailure=ownerStopRef.current?.preparePermissionAbortFailure();
    cleanupRun();
    // Preserve the existing single abort. A rejection does not mean the
    // native run is active or inactive, and is never a terminal receipt.
    return agentIPC.abort(scope.runId).catch(() => reportFailure?.());
  }, [canStopForPermission, cleanupRun]);

  return { canStopForPermission, stopForPermission };
}
