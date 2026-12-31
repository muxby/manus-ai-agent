


import React, { useState, useRef, useEffect, useCallback, useSyncExternalStore, useLayoutEffect } from 'react';
import { flushSync } from 'react-dom';
import {
  Send,
  Paperclip,
  Globe,
  BarChart3,
  BookOpen,
  LayoutTemplate,
  Bug,
  FileText,
  ListChecks,
  Sparkles,
  ShieldCheck,
  Wand2,
  MonitorCheck,
  Terminal,
  FolderOpen,
  Workflow,
  Cpu,
  Network,
  Braces,
  Gauge,
  ArrowRight,
  CheckCircle2,
  Layers3,
  Eye,
  Copy,
  Check,
  RotateCcw,
  History,
  X,
  FileDown,
  SlidersHorizontal,
  ChevronDown,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { WindowPreview } from '../screen/WindowPreview';
import { SelectedPngReview } from '../screen/SelectedPngReview';
import { getWorkspace, revokeWorkspace, selectWorkspace, subscribeWorkspace } from '../../tools/workspace';
import { WorkspaceEligibleFiles } from './WorkspaceEligibleFiles';
import {ComposerModelStatus} from './ComposerModelStatus';
import {MemoryNoteFinder} from './MemoryNoteFinder';
import {requestsSelectedMcp,parseSelectedMcp,currentSelectedMcpDraft,stageSelectedMcp,subscribeSelectedMcpDraft,getSelectedMcpDraft,discardSelectedMcpDraft,selectedMcpUnavailable,type SelectedMcpDraft} from '../../agent-core/agentSelectedMcp';
import {AgentWorkflowPresetTask} from './AgentWorkflowPresetTask';
import {parseAgentWorkflowRequest,requestsAgentWorkflowPreset,prepareAgentPreset,stageAgentPreset,workflowPresetInvalid,workflowPresetUnavailable,type PreparedAgentPreset} from '../../agent-core/agentWorkflowPreset';
import {PlainAttachmentInspection} from './PlainAttachmentInspection';
import { isTauri } from '@tauri-apps/api/core';
import { chooseOutputFolder, disconnectOutputFolder, getOutputFolder, outputFolderCancelNotice, subscribeOutputFolder } from '../../tools/workspace/output';
import { ATTACHMENT_EXTENSIONS, attachmentFiles, attachmentSubmissionProblem, attachmentUnavailable, attachmentSelectionNotice, isHtmlAttachment, summarizeAttachmentSelection, revokeAttachmentFiles, revokeMatchingAttachments, stageAttachmentFiles } from '../../tools/attachments';
import { ATTACHMENT_COMPOSER_NOTICE, LOOPBACK_READ_DISCLOSURE } from '../../tools/loopbackReadDisclosure';
import { acceptsAttachmentPickerResult, attachmentPickerKey } from '../../lib/attachmentPickerScope';
import { exactAttachmentDraftRequest, exactAttachmentSelectionProblem } from '../../lib/exactAttachmentDraft';
import { appendDraftText, composerDraftKey, composerDrafts, EMPTY_COMPOSER_DRAFT, uniqueDraftOwner, type ComposerDraftScope, type ComposerFocusRequest } from '../../lib/composerDrafts';
import { WorkspaceFolderPickerScope, folderPickerOwnerCurrent, sameDisplayedFolderGrant, type FolderPickerLocation } from '../../lib/workspaceFolderPickerScope';
import { encodeQueuedRun,conversationScope } from '../../agent-core/sessionHistory';
import { reviewedHistory,reviewedHistoryUnavailable,type ReviewedHistoryView,type ReviewedDraftState } from '../../agent-core/memory/reviewedHistory';
import { savedReviewedRecipient } from '../../agent-core/memory/reviewedHistorySources';
import { beginReviewedDraftRestriction,readReviewedDraftRestriction,restrictionCurrent,consumeReviewedDraftRestriction,localReviewedStorage,type ReviewedDraftRestriction } from '../../agent-core/memory/reviewedDraftRestriction';
import { ReviewedOlderHistoryChooser } from './ReviewedOlderHistoryChooser';
import { resolveOllamaEndpointChoice,selectedOllamaTag } from '../../providers/localOllama';
import { selectTeam } from '../../agent-core/reviewTeam';
import { requestedWorkspaceLiteralCount } from '../../agent-core/workspaceLiteralCount';
import { subscribeDigestSettings } from '../../agent-core/memory/digestEnrollment';
import { useAgentStore, adoptOutputSession, outputSessionOwner, uniqueOutputOwnerRecord, type AgentSession } from '../../store/useAgentStore';
import { useFeatureFlags } from '../../store/useFeatureFlags';
import {
  buildSessionIndexContent,
  createTranscriptMessage,
  normalizeAcceptedAgentEvent,
  normalizeAgentEvent,
  summarizeTranscript,
  useTranscriptStore,
} from '../../store/useTranscriptStore';
import { TaskQueueItem, useTaskQueueStore } from '../../store/useTaskQueueStore';
import { useAgentRuntimeStore } from '../../store/useAgentRuntimeStore';
import { AgentProfile, useAgentProfileStore } from '../../store/useAgentProfileStore';
import { estimateTokens, useCostStore } from '../../store/useCostStore';
import { recordedProviderAt, recordedProviderUsageAt } from '../../lib/recordedUsage';
import { useApprovalStore } from '../../store/useApprovalStore';
import { useWorkspaceIndexStore } from '../../store/useWorkspaceIndexStore';
import { conflictingPrivateSelection, eligibleMemoryNote, isCurrentMemoryNote, memoryNoteDraftMatchesSelection, memoryNoteUnavailable,
  revokeTaskMemoryNote, stageMemoryNote, taskMemoryNote, type MemoryNoteDraft } from '../../tools/memoryNotes';
import { useSettingsStore } from '../../store/useSettingsStore';
import { MessageFeed, TokenUsageDashboard, MessageSearch, PinnedMessages } from '../MessageFeed';
import { ordinaryReadAloudAnswer, useWorkspaceReadAloud } from '../MessageFeed/readAloudOwner';
import { useWorkspaceMessagePins } from '../MessageFeed/messagePinOwner';
import { RunTimeline } from '../agent/RunTimeline';
import { TaskQueuePanel } from '../agent/TaskQueuePanel';
import { AgentProfileSelector } from '../agent/AgentProfileSelector';
import { AgentOperationsPanel } from '../agent/AgentOperationsPanel';
import { transcriptText } from '../../lib/sessionTranscriptExport';
import { captureCurrentTranscript, copyScopedText, ownsWorkspaceCopy } from '../../lib/scopedTranscriptActions';
import { composerDirectiveProblem, encodeComposerBrief, renderComposerBrief, type ComposerBrief } from '../../agent-core/composerBrief';
import { composerTextOnly,decodeTextOnly } from '../../agent-core/textOnly';
import { hasVerifiedLocalNoteLookupSource, requestedLocalNoteDigitsField } from '../../agent-core/noteDigitsReport';
import { showHtmlVerbatimPlainText } from '../../agent-core/htmlVerbatimReport';
import { useAgentStream } from '../../hooks/useAgentStream';
import { matchingQueuedTask, validQueueHistoryChoice, nextReadyQueuedTask, queueHasSubmissionRoom, queueCapacityMessage, QueueSubmissionRefusal } from '../../agent-core/queueDispatch';
import { useSession } from '../../hooks/useDatabase';
import { visibleSessionTitle } from '../../lib/sessionPresentation';
import { VoiceInputButton, type VoiceInputHandle } from '../voice/VoiceInputButton';
import { NotificationService } from '../../agent-core/os/NotificationService';
import { AnimatePresence, motion } from 'motion/react';

interface WorkspaceCanvasProps {
  composerFocus?: ComposerFocusRequest | null;
  onShowActivity?: () => void;
  onShowPromptLibrary?: () => void;
  onShowTemplates?: () => void;
}

const QUICK_ACTIONS: Array<{
  label: string;
  prompt: string;
  icon: LucideIcon;
  color: string;
}> = [
  {
    label: 'Research',
    prompt: 'Research this topic in detail. Summarize the key facts, risks, tradeoffs, and recommended next steps:',
    icon: Globe,
    color: 'text-cyan-400',
  },
  {
    label: 'Code Review',
    prompt: 'Review this codebase for correctness, UX gaps, maintainability, and missing tests. Prioritize concrete fixes:',
    icon: ShieldCheck,
    color: 'text-emerald-400',
  },
  {
    label: 'Debug',
    prompt: 'Debug this issue systematically. Identify the likely root cause, inspect the relevant files, and implement the fix:',
    icon: Bug,
    color: 'text-red-400',
  },
  {
    label: 'Plan',
    prompt: 'Create an implementation plan with milestones, impacted files, acceptance criteria, and verification steps for:',
    icon: ListChecks,
    color: 'text-amber-400',
  },
  {
    label: 'Docs',
    prompt: 'Improve the documentation for this project. Cover setup, architecture, workflows, and troubleshooting:',
    icon: FileText,
    color: 'text-blue-400',
  },
];

const COMMAND_MODES: Array<{
  id: 'auto' | 'research' | 'build' | 'debug' | 'review';
  label: string;
  instruction: string;
  icon: LucideIcon;
}> = [
  {
    id: 'auto',
    label: 'Auto',
    instruction: 'Choose the best execution strategy for the task.',
    icon: Wand2,
  },
  {
    id: 'research',
    label: 'Research',
    instruction: 'Prioritize evidence gathering, source comparison, and synthesis before recommendations.',
    icon: Globe,
  },
  {
    id: 'build',
    label: 'Build',
    instruction: 'Prioritize implementation, UI polish, working controls, and verification.',
    icon: Braces,
  },
  {
    id: 'debug',
    label: 'Debug',
    instruction: 'Prioritize reproduction, root-cause analysis, minimal fixes, and regression checks.',
    icon: Bug,
  },
  {
    id: 'review',
    label: 'Review',
    instruction: 'Prioritize correctness risks, UX issues, maintainability, and missing tests.',
    icon: ShieldCheck,
  },
];

const CONTEXT_OPTIONS: Array<{
  id: 'workspace' | 'web' | 'code' | 'terminal' | 'visual';
  label: string;
  instruction: string;
  icon: LucideIcon;
}> = [
  {
    id: 'workspace',
    label: 'Workspace',
    instruction: 'Use only files selected for this session. Workspace reads follow their approval rules; a separate desktop output folder allows new text files only after both confirmations.',
    icon: FolderOpen,
  },
  {
    id: 'web',
    label: 'Web guidance',
    instruction: 'Reason from web material supplied with the task. This context does not search or browse the web.',
    icon: Network,
  },
  {
    id: 'code',
    label: 'Code review',
    instruction: 'Review supplied code or text read from a selected workspace and suggest changes. This context does not edit source files.',
    icon: Braces,
  },
  {
    id: 'terminal',
    label: 'Command guidance',
    instruction: 'Explain or draft commands for the user without running them.',
    icon: Terminal,
  },
  {
    id: 'visual',
    label: 'Visual review',
    instruction: 'Reason from the visual details provided in the task. This context does not inspect the screen, browser, or console.',
    icon: MonitorCheck,
  },
];

const DECK_METRICS = [
  { label: 'Modes', value: COMMAND_MODES.length.toString(), icon: Cpu },
  { label: 'Context', value: CONTEXT_OPTIONS.length.toString(), icon: Layers3 },
  { label: 'Checks', value: '3', icon: CheckCircle2 },
];

const COMPOSER_OPTIONS_STORAGE_KEY = 'manus-composer-options-open';
const RECENT_OBJECTIVES_STORAGE_KEY = 'manus-recent-objectives';

interface RecentObjective {
  id: string;
  text: string;
  mode: string;
  createdAt: number;
}

function createSessionTitle(text: string): string {
  const firstLine = text
    .split('\n')
    .map(line => line.trim())
    .find(Boolean);

  if (!firstLine) return 'New Session';
  return firstLine.length > 64 ? `${firstLine.slice(0, 61)}...` : firstLine;
}


// Read live store and exact unique composer scope, not the last React render.
function currentFolderPickerLocation():FolderPickerLocation {
  const state=useAgentStore.getState(),scope=composerDrafts.getScope();
  return {owner:state.currentSessionId,view:state.view,
    scope:composerDrafts.isCurrent(scope)&&scope.owner===uniqueDraftOwner(state.currentSessionId,state.sessions)?scope:undefined};
}

// Fail-closed fallback for an observed intent whose durable marker could not be saved. No source/permission in memory set.
const pendingReviewedSessions=new Set<string>();
export const WorkspaceCanvas: React.FC<WorkspaceCanvasProps> = ({
  composerFocus,
  onShowActivity,
  onShowPromptLibrary,
  onShowTemplates,
}) => {
  const { sessions, currentSessionId, addSession, setCurrentSession, updateSession, updateStatus } = useAgentStore();
  const readAloud = useWorkspaceReadAloud();
  const {
    messagesBySession,
    eventsBySession,
    summariesBySession,
    addMessage,
    addEvent,
    setSummary,
  } = useTranscriptStore();
  const {
    tasks,
    runnerEnabled,
    enqueueTask,
    startTask,
    completeTask,
    failTask,
    cancelTask,
  } = useTaskQueueStore();
  const runnerReady = useAgentRuntimeStore(state => state.ready);
  const { profiles, activeProfileId } = useAgentProfileStore();
  const { modelConfig } = useSettingsStore();
  const { addRecord: addCostRecord } = useCostStore();
  const { addRequest: addApprovalRequest } = useApprovalStore();
  const upsertIndexDocument = useWorkspaceIndexStore((state) => state.upsertDocument);
  const noteDocuments = useWorkspaceIndexStore(state => state.documents);
  const availableNotes = noteDocuments.filter(eligibleMemoryNote);
  // The picker remains restricted by its existing predicate. Only report
  // how many stored notes were excluded, never their titles or text.
  const unavailableNoteCount = noteDocuments.filter(note => note?.source === 'memory').length - availableNotes.length;
  const { flags } = useFeatureFlags();
  const draftScope=useSyncExternalStore(composerDrafts.subscribe,composerDrafts.getScope,composerDrafts.getScope);
  const scopedDraft=useSyncExternalStore(composerDrafts.subscribe,
    ()=>composerDrafts.snapshot(draftScope),()=>EMPTY_COMPOSER_DRAFT);
  // External store notifications can precede React's session render.
  const inputValue=draftScope.owner===currentSessionId?scopedDraft.text:'';
  const draftIssue=draftScope.owner===undefined?'Select a live session before editing its draft.':draftScope.owner===currentSessionId?scopedDraft.issue:'';
  const setInputValue=useCallback((change:string|((previous:string)=>string))=>{
    if(draftScope.owner!==currentSessionId||useAgentStore.getState().currentSessionId!==currentSessionId)return false;
    return composerDrafts.update(draftScope,change);
  },[draftScope,currentSessionId]);
  // One unsent, non-persisted choice owned by this exact draft generation.
  // Do not carry it through a view/owner transition or another Send.
  const [historyIsolationScope,setHistoryIsolationScope]=useState<ComposerDraftScope|null>(null);
  const historyIsolationRef=useRef<ComposerDraftScope|null>(null);
  const historyIsolationButton=useRef<HTMLButtonElement>(null);
  type ReviewedUi={scope:ComposerDraftScope;view:ReviewedHistoryView;approved:number};
  const reviewedEpoch=useRef(0),reviewedRead=useRef<()=>ReviewedDraftState|undefined>(()=>undefined),reviewedUiRef=useRef<ReviewedUi|null>(null);
  const reviewMarker=useRef<ReviewedDraftRestriction|null>(null);
  const currentOnlyReview=useRef<{scope:ComposerDraftScope;raw:string;pin:ReviewedDraftRestriction}|null>(null);
  const freshRestriction=()=>currentSessionId?readReviewedDraftRestriction(localReviewedStorage(),currentSessionId):undefined;
  const hasReviewRestriction=(pin=freshRestriction())=>!!currentSessionId&&(pendingReviewedSessions.has(currentSessionId)||!!pin?.pending);
  const currentOnlyReviewValid=()=>currentOnlyReview.current?.scope===draftScope&&currentOnlyReview.current.raw===composerDrafts.snapshot(draftScope).text&&historyIsolationRef.current===draftScope;

  const [reviewedUi,setReviewedUi]=useState<ReviewedUi|null>(null),[,refreshReviewed]=useState(0);
  const retireReviewed=useCallback(()=>{++reviewedEpoch.current;const visible=!!reviewedUiRef.current||!!reviewedHistory.getView();reviewedUiRef.current=null;reviewMarker.current=null;reviewedHistory.retireDraft();if(visible)setReviewedUi(null);},[]);
  const isolateHistory=historyIsolationScope===draftScope;
  const retireHistoryIsolation=useCallback(()=>{
    historyIsolationRef.current=null;
    setHistoryIsolationScope(null);
  },[]);
  useLayoutEffect(()=>{
    const offOwner=useAgentStore.subscribe((next,previous)=>{
      if(next.view!==previous.view||next.currentSessionId!==previous.currentSessionId||
        uniqueDraftOwner(next.currentSessionId,next.sessions)!==uniqueDraftOwner(previous.currentSessionId,previous.sessions))
        retireHistoryIsolation();
    });
    const offDraft=composerDrafts.subscribe(()=>{
      if(historyIsolationRef.current&&!composerDrafts.isCurrent(historyIsolationRef.current))retireHistoryIsolation();
    });
    return ()=>{offOwner();offDraft();historyIsolationRef.current=null;};
  },[retireHistoryIsolation]);
  const historyChoiceCurrent=()=>{
    const live=useAgentStore.getState(),button=historyIsolationButton.current;
    return live.view==='workspace'&&live.currentSessionId===currentSessionId&&
      uniqueDraftOwner(live.currentSessionId,live.sessions)===draftScope.owner&&composerDrafts.isCurrent(draftScope)&&
      (historyIsolationRef.current===null||historyIsolationRef.current===draftScope)&&
      isolateHistory===(historyIsolationRef.current===draftScope)&&!!button?.isConnected&&!button.disabled&&
      button.type==='button'&&button.textContent==='Use only this message'&&button.getAttribute('aria-pressed')===String(isolateHistory)&&historyIsolationButton.current===button;
  };
  const toggleHistoryIsolation=(event:React.MouseEvent<HTMLButtonElement>)=>{
    if(!event.nativeEvent.isTrusted||document.hidden||!document.hasFocus()||event.currentTarget!==historyIsolationButton.current||
      !(event.target instanceof Node)||!event.currentTarget.contains(event.target)||!historyChoiceCurrent())return;
    const pin=freshRestriction(),pending=hasReviewRestriction(pin);
    if(pending&&pin){currentOnlyReview.current={scope:draftScope,raw:composerDrafts.snapshot(draftScope).text,pin};retireReviewed();refreshReviewed(n=>n+1);}
    const next=pending?draftScope:isolateHistory?null:draftScope;
    historyIsolationRef.current=next;
    setHistoryIsolationScope(next);
  };
  const [activeMode, setActiveMode] = useState<(typeof COMMAND_MODES)[number]['id']>('auto');
  const [enabledContext, setEnabledContext] = useState<string[]>(['workspace', 'code', 'visual']);
  // A file selection mutation retires the local inspection synchronously,
  // before React can commit a replacement or an A→B→A selection. The
  // published revision travels with the actual committed selected File list.
  const attachmentInspectionEpoch=useRef(0);
  const retireAttachmentInspection=useCallback(()=>++attachmentInspectionEpoch.current,[]);
  const currentAttachmentInspectionEpoch=useCallback(()=>attachmentInspectionEpoch.current,[]);
  const [attachmentDraft, setAttachmentDraft] = useState<{ owner: string | null; files: File[]; notice: string; inspectionEpoch:number }>({
    owner: currentSessionId, files: [], notice: '', inspectionEpoch:0,
  });
  const [, refreshAttachmentAccess] = useState(0);
  const [noteDraft, setNoteDraft] = useState<MemoryNoteDraft>();
  // Exact-count draft reviews must not survive a note being selected and
  // removed again before React commits the new selection.
  const noteDraftGeneration=useRef(0);
  const noteDraftEpoch=noteDraftGeneration.current;
  const noteDraftRef = useRef<MemoryNoteDraft | undefined>(undefined);
  const noteSelectRef = useRef<HTMLSelectElement>(null);
  const [notePickerRevision, setNotePickerRevision] = useState(0);
  const setMemoryNoteDraft = useCallback((next: MemoryNoteDraft | undefined) => {
    ++noteDraftGeneration.current;
    noteDraftRef.current = next;
    setNoteDraft(next);
  }, []);
  const clearNoteDraft = useCallback(() => {
    setMemoryNoteDraft(undefined);
    // Replace the actual control on clear/submit. Native WebViews must not
    // retain an old option selection when the same note is attached again.
    setNotePickerRevision(previous => previous + 1);
  }, [setMemoryNoteDraft]);
  const selectedNote = noteDraft && noteDraft.owner === currentSessionId ? noteDraft.note : undefined;
  const validNote = selectedNote && isCurrentMemoryNote(selectedNote);
  const [noteNotice, setNoteNotice] = useState('');
  const [queueRefusal, setQueueRefusal] = useState<{scope: ComposerDraftScope; message: string}>();
  const attachedFiles = attachmentDraft.owner === currentSessionId ? attachmentDraft.files : [];
  const attachmentNotice = attachmentDraft.owner === currentSessionId ? attachmentDraft.notice : '';
  const updateAttachmentSelection = useCallback((selection: File[]) => {
    // A DOM event or a queued state update may outlive its rendered session.
    // Reject before revoking a selected file or retaining its name/content.
    if (!selection.length || useAgentStore.getState().currentSessionId !== currentSessionId) return;
    const inspectionEpoch=retireAttachmentInspection();
    if (currentSessionId) revokeMatchingAttachments(currentSessionId, selection);
    setAttachmentDraft(previous => {
      if (useAgentStore.getState().currentSessionId !== currentSessionId) return previous;
      const current = previous.owner === currentSessionId ? previous.files : [];
      const summary=summarizeAttachmentSelection(current,selection);
      return {owner:currentSessionId,files:summary.files,notice:attachmentSelectionNotice(summary),inspectionEpoch};
    });
  }, [currentSessionId,retireAttachmentInspection]);
  useEffect(() => {
    setAttachmentDraft(previous => previous.owner === currentSessionId
      ? previous : { owner: currentSessionId, files: [], notice: '', inspectionEpoch:attachmentInspectionEpoch.current });
    if (noteDraftRef.current && noteDraftRef.current.owner !== currentSessionId) clearNoteDraft();
    setNoteNotice('');
  }, [currentSessionId, clearNoteDraft]);
  const updateNoteSelection = (control: HTMLSelectElement) => {
    // Ignore detached controls and events delivered after a session switch.
    if (control !== noteSelectRef.current || useAgentStore.getState().currentSessionId !== currentSessionId) return;
    const note = useWorkspaceIndexStore.getState().documents.find(item => item.id === control.value && eligibleMemoryNote(item));
    setMemoryNoteDraft(note ? {owner:currentSessionId,note} : undefined);
    setNoteNotice('');
  };
  const [previewScope,setPreviewScope]=useState<ComposerDraftScope|null>(null);
  const showBriefPreview=previewScope===draftScope;
  const setShowBriefPreview=(visible:boolean)=>setPreviewScope(visible?draftScope:null);
  // Collapsed by default; remembered so users who live in the options keep them open.
  const [showComposerOptions, setShowComposerOptions] = useState(() => {
    try {
      return window.localStorage.getItem(COMPOSER_OPTIONS_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [showOperations, setShowOperations] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<{scope:ComposerDraftScope;kind:'brief'|'transcript';result:'copied'|'failed'}|null>(null);
  const copyEpoch = useRef(0);
  useEffect(()=>()=>{++copyEpoch.current;},[]);
  const copiedBrief = copyFeedback?.scope===draftScope && copyFeedback.kind==='brief' && copyFeedback.result==='copied';
  const briefCopyFailed = copyFeedback?.scope===draftScope && copyFeedback.kind==='brief' && copyFeedback.result==='failed';
  const copiedTranscript = copyFeedback?.scope===draftScope && copyFeedback.kind==='transcript' && copyFeedback.result==='copied';
  const transcriptCopyFailed = copyFeedback?.scope===draftScope && copyFeedback.kind==='transcript' && copyFeedback.result==='failed';
  const [recentObjectives, setRecentObjectives] = useState<RecentObjective[]>(() => {
    try {
      const stored = window.localStorage.getItem(RECENT_OBJECTIVES_STORAGE_KEY);
      const parsed = stored ? JSON.parse(stored) : [];
      return Array.isArray(parsed) ? parsed.slice(0, 6) : [];
    } catch {
      return [];
    }
  });
  const [activeRunSessionId, setActiveRunSessionId] = useState<string | null>(null);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const messagePins = useWorkspaceMessagePins();
  const { session, messages: persistedMessages } = useSession(currentSessionId || '');
  const { events, currentThought, status: agentStatus, isRunning, streamReady, canStart, executeTask, abort } = useAgentStream();
  // File references belong to the selected File objects, not to the persisted, editable draft.
  const objective = inputValue.trim() || (selectedNote ? 'Review the selected memory note.' : attachedFiles.length ? 'Review the attached file references.' : '');
  const wordCount = inputValue.trim() ? inputValue.trim().split(/\s+/).length : 0;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const [folderFeedback, setFolderFeedback] = useState('');
  const [folderPicker]=useState(()=>new WorkspaceFolderPickerScope<HTMLInputElement>());
  const [folderPickerGeneration,setFolderPickerGeneration]=useState(folderPicker.generation);
  const retireFolderPicker=useCallback((locationChanged=false)=>{
    setFolderPickerGeneration(folderPicker.invalidate(locationChanged));
  },[folderPicker]);
  useLayoutEffect(()=>{
    // App hides rather than unmounts the workspace. Invalidate synchronously
    // on actual owner/view changes, including a same-task A→B→A transition.
    setFolderPickerGeneration(folderPicker.generation);
    let previous=currentFolderPickerLocation();
    const offOwner=useAgentStore.subscribe((state,prior)=>{
      const next=currentFolderPickerLocation();
      if(state.currentSessionId!==prior.currentSessionId||state.view!==prior.view
        ||uniqueDraftOwner(state.currentSessionId,state.sessions)!==uniqueDraftOwner(prior.currentSessionId,prior.sessions)
        ||next.owner!==previous.owner||next.view!==previous.view||next.scope!==previous.scope){
        retireFolderPicker(true);setFolderFeedback('');
      }
      previous=next;
    });
    const offGrant=subscribeWorkspace(()=>retireFolderPicker());
    return ()=>{offOwner();offGrant();folderPicker.invalidate(true);};
  },[folderPicker,retireFolderPicker]);
  const [, refreshFolder] = useState(0);
  // React to the live grant, including revocation outside this composer.
  const folder = useSyncExternalStore(subscribeWorkspace,()=>getWorkspace(currentSessionId));
  // This ref/DOM-only guard can be rechecked after the final live model and
  // grant lookup, including a raw note selection changed without an event.
  const countDraftControlsCurrent=()=>{
    const noteControl=noteSelectRef.current;
    return draftScope.owner===currentSessionId&&typeof currentSessionId==='string'&&
      folderPicker.generation===folderPickerGeneration&&attachmentInspectionEpoch.current===attachmentDraft.inspectionEpoch&&
      noteDraftGeneration.current===noteDraftEpoch&&noteDraftRef.current===undefined&&
      (!noteControl||(noteControl.isConnected&&noteControl.value===''))&&noteSelectRef.current===noteControl&&
      attachedFiles.length===0&&enabledContext.includes('workspace');
  };
  const outputFolder=useSyncExternalStore(subscribeOutputFolder,()=>getOutputFolder(currentSessionId));
  const desktopOutput=isTauri();
  const [outputNotice,setOutputNotice]=useState('');
  const [choosingOutput,setChoosingOutput]=useState(false);
  const outputPickerControl=useRef<HTMLButtonElement>(null);
  const outputPick=useRef<{invalidate:()=>void}|null>(null);
  useLayoutEffect(()=>()=>{outputPick.current?.invalidate();outputPick.current=null;},[]);
  const pickOutput=async(event:React.MouseEvent<HTMLButtonElement>)=>{
    const button=event.currentTarget,owner=currentSessionId,scope=draftScope,state=useAgentStore.getState();
    const record=owner===null?undefined:uniqueOutputOwnerRecord(state.sessions,owner);
    const settings=useSettingsStore.getState(),model=settings.modelConfig,accessPoints=settings.providerAccessPoints;
    const provider=model.provider,modelName=model.model,baseUrl=model.baseUrl,accessPoint=accessPoints[provider];
    const running=(tasks:readonly TaskQueueItem[])=>tasks.some(task=>task.status==='running');
    if(outputPick.current||choosingOutput||isRunning||activeTaskId||running(useTaskQueueStore.getState().tasks)||
      !event.nativeEvent.isTrusted||button!==outputPickerControl.current||!button.isConnected||button.disabled||button.type!=='button'||
      button.textContent!==(outputFolder?'Change output folder':'Choose output folder')||getOutputFolder(owner)!==outputFolder||
      !(event.target instanceof Node)||!button.contains(event.target)||document.hidden||!document.hasFocus()||
      !folderPickerOwnerCurrent(scope,currentFolderPickerLocation())||owner!==null&&!record)return;
    const sessionId=owner??crypto.randomUUID(),replacedSelection=Boolean(outputFolder);
    if(owner===null&&state.sessions.some(item=>item.id===sessionId))return;
    const originalDraft=composerDrafts.snapshot(scope);
    let expired=false,minted:AgentSession|undefined,adoptedDraft:ReturnType<typeof composerDrafts.snapshot>|undefined;
    const receipt={invalidate:()=>{expired=true;}};
    outputPick.current=receipt;
    const ownerAt=(next:ReturnType<typeof useAgentStore.getState>)=>owner===null?undefined:uniqueOutputOwnerRecord(next.sessions,owner);
    const original=(next:ReturnType<typeof useAgentStore.getState>)=>next.view==='workspace'&&next.currentSessionId===owner&&ownerAt(next)===record;
    const adopted=(next:ReturnType<typeof useAgentStore.getState>)=>owner===null&&!!minted&&next.view==='workspace'&&
      next.currentSessionId===sessionId&&uniqueOutputOwnerRecord(next.sessions,sessionId)===minted;
    const scopeCurrent=()=>{
      const live=useAgentStore.getState(),draft=composerDrafts.getScope(),prefs=useSettingsStore.getState();
      if(expired||outputPick.current!==receipt||prefs.modelConfig!==model||prefs.providerAccessPoints!==accessPoints||
        model.provider!==provider||model.model!==modelName||model.baseUrl!==baseUrl||accessPoints[provider]!==accessPoint||
        running(useTaskQueueStore.getState().tasks)||!composerDrafts.isCurrent(draft))return false;
      let exact=original(live)&&draft===scope&&composerDrafts.snapshot(draft)===originalDraft;
      if(!exact&&adopted(live)&&draft.owner===sessionId&&draft.generation===scope.generation+1){
        const snapshot=composerDrafts.snapshot(draft);
        if(!adoptedDraft&&snapshot.text===''&&!snapshot.issue)adoptedDraft=snapshot;
        exact=snapshot===adoptedDraft;
      }
      return exact&&!expired&&outputPick.current===receipt&&useAgentStore.getState()===live&&
        useSettingsStore.getState()===prefs&&composerDrafts.getScope()===draft;
    };
    const offOwner=useAgentStore.subscribe((next,previous)=>{
      // Pending receipt requires the exact record (ordinary running-state
      // replacement also retires it), view and location. The no-session
      // sentinel may adopt exactly its own single atomic session insertion.
      if(!(original(next)&&original(previous)||adopted(next)&&original(previous)||adopted(next)&&adopted(previous))||!scopeCurrent())receipt.invalidate();
    });
    const offScope=composerDrafts.subscribe(()=>{if(!scopeCurrent())receipt.invalidate();});
    const offPrefs=useSettingsStore.subscribe((next,previous)=>{
      if(next.modelConfig!==previous.modelConfig||next.providerAccessPoints!==previous.providerAccessPoints||!scopeCurrent())receipt.invalidate();
    });
    const offQueue=useTaskQueueStore.subscribe((next,previous)=>{
      if(running(next.tasks)||running(previous.tasks)||!scopeCurrent())receipt.invalidate();
    });
    setChoosingOutput(true);setOutputNotice('');
    try{
      const selected=await chooseOutputFolder(sessionId,{current:scopeCurrent,adopt:()=>{
        if(!scopeCurrent())return;
        if(owner===null){
          minted={id:sessionId,title:'Workspace output',status:'idle',timestamp:Date.now()};
          if(!adoptOutputSession(minted,scope,scopeCurrent)||!scopeCurrent()||!adopted(useAgentStore.getState()))return;
        }
        const epoch=outputSessionOwner(useAgentStore.getState().sessions,sessionId);
        if(!epoch||!scopeCurrent())return;
        return Object.freeze({epoch,current:()=>outputSessionOwner(useAgentStore.getState().sessions,sessionId)===epoch});
      }});
      if(!selected){
        if(scopeCurrent())setOutputNotice(outputFolderCancelNotice(replacedSelection));
        return;
      }
      if(!scopeCurrent()||getOutputFolder(sessionId)!==selected){await disconnectOutputFolder(sessionId,selected);return;}
      const acceptedScope=composerDrafts.getScope();
      setEnabledContext(previous=>composerDrafts.isCurrent(acceptedScope)&&useAgentStore.getState().view==='workspace'&&
        getOutputFolder(sessionId)===selected&&!previous.includes('workspace')?[...previous,'workspace']:previous);
    }catch(error){
      if(scopeCurrent())setOutputNotice(typeof error==='string'?error:error instanceof Error?error.message:'The desktop output folder is unavailable.');
    }finally{
      offOwner();offScope();offPrefs();offQueue();
      if(outputPick.current===receipt){outputPick.current=null;setChoosingOutput(false);}
    }
  };
  const forgetOutput=async(event:React.MouseEvent<HTMLButtonElement>)=>{
    const button=event.currentTarget;
    if(!event.nativeEvent.isTrusted||!currentSessionId||!outputFolder||!composerDrafts.isCurrent(draftScope)||
      !button.isConnected||button.disabled||button.textContent!=='Disconnect output folder'||!(event.target instanceof Node)||
      !button.contains(event.target)||document.hidden||useAgentStore.getState().view!=='workspace'||
      useAgentStore.getState().currentSessionId!==currentSessionId||getOutputFolder(currentSessionId)!==outputFolder)return;
    outputPick.current?.invalidate();
    setOutputNotice('');
    try{await disconnectOutputFolder(currentSessionId,outputFolder);}
    catch{if(composerDrafts.isCurrent(draftScope))setOutputNotice('Output access ended in this view. Reopen the app to clear the desktop selection.');}
  };
  // Context/profile turn-off is revocation, not the explicit Disconnect
  // button gesture. After the existing read-folder owner gate succeeds,
  // retire only this current scope's pending chooser and actual exact grant.
  const forgetOutputForContext=():boolean=>{
    const owner=currentSessionId,scope=draftScope,locationGeneration=folderPicker.locationGeneration;
    const current=()=>scope.owner===owner&&
      folderPicker.locationCurrent(scope,locationGeneration,currentFolderPickerLocation());
    if(!current())return false;
    outputPick.current?.invalidate();
    if(!current())return false;
    const actual=getOutputFolder(owner);
    if(!current())return false;
    setOutputNotice('');
    if(getOutputFolder(owner)!==actual||!current())return false;
    if(owner&&actual){
      // The exact renderer grant retires synchronously; native revocation
      // may settle later and must never clear a replacement selection.
      void disconnectOutputFolder(owner,actual).catch(()=>{
        if(current()&&!getOutputFolder(owner)&&current())
          setOutputNotice('Output access ended in this view. Reopen the app to clear the desktop selection.');
      });
    }
    const remaining=getOutputFolder(owner);
    if(!current())return false;
    if(remaining){
      setOutputNotice('The output folder changed. Review the new selection before disabling workspace context.');
      return false;
    }
    return true;
  };
  const openFolderPicker = () => {
    const priorInput=folderInputRef.current, live=currentFolderPickerLocation();
    if(!priorInput?.isConnected||draftScope.owner!==currentSessionId||!folderPickerOwnerCurrent(draftScope,live)
      ||folderPickerGeneration!==folderPicker.generation)return;
    // Each launch uses a new input identity, even if a prior native picker
    // failed to deliver a cancel event. Remount inside the user's click.
    let generation=folderPicker.generation;
    flushSync(()=>{generation=folderPicker.invalidate();setFolderPickerGeneration(generation);});
    const input=folderInputRef.current,afterRemount=currentFolderPickerLocation();
    if(!input||input===priorInput||afterRemount.owner!==currentSessionId
      ||!folderPicker.begin(generation,input,folderInputRef.current,draftScope,afterRemount)){
      if(folderPicker.generation===generation)retireFolderPicker();return;
    }
    input.addEventListener('cancel',()=>{
      if(folderPicker.consume(input,folderInputRef.current,currentFolderPickerLocation()))retireFolderPicker();
    },{once:true});
    try { input.click(); }
    catch {
      const receipt=folderPicker.consume(input,folderInputRef.current,currentFolderPickerLocation());
      if(receipt){retireFolderPicker();setFolderFeedback('Could not open the folder picker.');}
    }
  };
  const chooseFolder = (event: React.ChangeEvent<HTMLInputElement>) => {
    const input=event.currentTarget;
    const receipt=folderPicker.consume(input,folderInputRef.current,currentFolderPickerLocation());
    // Do not inspect even File metadata before validating the one-shot lease.
    if(!receipt){input.value='';return;}
    let selected:ReturnType<typeof selectWorkspace>|undefined;
    let id:string|undefined;
    const owner=receipt.scope.owner;
    const locationStillCurrent=()=>folderPicker.locationCurrent(receipt.scope,receipt.locationGeneration,currentFolderPickerLocation());
    try {
      const files=input.files;
      if(!folderPicker.beforeCommit(receipt,folderInputRef.current,currentFolderPickerLocation())||!files?.length
        ||!folderPicker.beforeCommit(receipt,folderInputRef.current,currentFolderPickerLocation()))return;
      id=owner??crypto.randomUUID();
      if(owner===null&&useAgentStore.getState().sessions.some(session=>session.id===id))return;
      selected=selectWorkspace(id,files,()=>folderPicker.beforeCommit(receipt,folderInputRef.current,currentFolderPickerLocation()));
      // Our own synchronous grant notification retires the picker epoch.
      // Check location and exact committed selection, not that retired epoch.
      if(!selected||!locationStillCurrent()||getWorkspace(id)!==selected){
        if(selected&&owner===null&&getWorkspace(id)===selected&&!useAgentStore.getState().sessions.some(session=>session.id===id))revokeWorkspace(id);
        return;
      }
      if(owner===null){
        addSession({id,title:'Workspace session',status:'idle',timestamp:Date.now()});
        if(!locationStillCurrent()||getWorkspace(id)!==selected)return;
        const locationGeneration=folderPicker.locationGeneration;
        setCurrentSession(id);
        const next=currentFolderPickerLocation();
        if(next.owner!==id||!folderPickerOwnerCurrent(next.scope,next)
          ||folderPicker.locationGeneration!==locationGeneration+1||getWorkspace(id)!==selected)return;
      }
      const publish=currentFolderPickerLocation(),publishEpoch=folderPicker.locationGeneration;
      if(publish.owner!==id||!folderPickerOwnerCurrent(publish.scope,publish)||getWorkspace(id)!==selected)return;
      setEnabledContext(prev=>folderPicker.locationCurrent(publish.scope,publishEpoch,currentFolderPickerLocation())&&getWorkspace(id!)===selected
        ?prev.includes('workspace')?prev:[...prev,'workspace']:prev);
      setFolderFeedback('');
      refreshFolder(n=>n+1);
    } catch(error) {
      if(!selected&&locationStillCurrent()&&folderPicker.generation===receipt.generation)
        setFolderFeedback(error instanceof Error?error.message:'Could not select folder.');
    } finally {
      input.value='';
      if(folderPicker.generation===receipt.generation)retireFolderPicker();
    }
  };
  const forgetFolder = (displayedOnly=false):boolean => {
    const locationGeneration=folderPicker.locationGeneration;
    const stillOwner=()=>draftScope.owner===currentSessionId
      &&folderPicker.locationCurrent(draftScope,locationGeneration,currentFolderPickerLocation());
    if(!stillOwner())return false;
    // Stale explicit Disconnect protects the exact displayed grant. But
    // disabling workspace context/profile must disconnect the current
    // owner's actual grant, including a same-owner replacement not rendered.
    if(displayedOnly&&!sameDisplayedFolderGrant(folder,getWorkspace(currentSessionId)))return false;
    retireFolderPicker();
    if(!stillOwner())return false;
    const actual=getWorkspace(currentSessionId);
    if(currentSessionId&&actual&&(!displayedOnly||sameDisplayedFolderGrant(folder,actual)))revokeWorkspace(currentSessionId);
    if(!stillOwner())return false;
    // A synchronous revoke listener may install another valid grant.
    // Leave that newer grant alone and don't mark the context as off.
    if(!displayedOnly&&getWorkspace(currentSessionId)){
      setFolderFeedback('The read folder changed. Review the new selection before disabling workspace context.');
      return false;
    }
    setFolderFeedback('');
    refreshFolder(n=>n+1);
    return true;
  };
  const processedEventCountRef = useRef(0);
  const processedRunRef = useRef<string | null>(null);
  const activeTaskPayloadRef = useRef('');
  const activeSessionId = currentSessionId;
  const viewingOwnRun = activeRunSessionId !== null && activeRunSessionId === currentSessionId;
  const status = viewingOwnRun ? agentStatus : 'idle';
  const displayRunning = viewingOwnRun && isRunning;
  const taskAttachments = tasks.filter(task => task.sessionId === currentSessionId
    && (task.status === 'running' || task.status === 'queued'))
    .flatMap(task => attachmentFiles(task.sessionId, task.id).map(file => ({ task, file })));
  const taskNotes = tasks.filter(task => task.sessionId === currentSessionId
    && (task.status === 'running' || task.status === 'queued') && task.requiresLocalNote === true)
    .flatMap(task => { const note = taskMemoryNote(task.sessionId, task.id); return note ? [{task,note}] : []; });
  const transcriptMessages = activeSessionId ? messagesBySession[activeSessionId] || [] : [];
  const transcriptEvents = activeSessionId ? eventsBySession[activeSessionId] || [] : [];
  const currentSummary = activeSessionId ? summariesBySession[activeSessionId] : undefined;
  const storeSession = sessions.find(item => item.id === currentSessionId);
  const displayTitle = visibleSessionTitle(currentSessionId,storeSession,session);
  const activeProfile = profiles.find((profile) => profile.id === activeProfileId) || profiles[0];

  useEffect(() => {
    updateStatus(agentStatus);
  }, [agentStatus, updateStatus]);

  useEffect(() => {
    try {
      window.localStorage.setItem(COMPOSER_OPTIONS_STORAGE_KEY, showComposerOptions ? '1' : '0');
    } catch {
      // localStorage may be unavailable in restricted browser contexts.
    }
  }, [showComposerOptions]);

  useEffect(() => {
    try {
      window.localStorage.setItem(RECENT_OBJECTIVES_STORAGE_KEY, JSON.stringify(recentObjectives));
    } catch {
      // localStorage may be unavailable in restricted browser contexts.
    }
  }, [recentObjectives]);

  useEffect(() => {
     // Check last event for completion/error
     if (events.length === 0) {
        processedEventCountRef.current = 0;
        return;
     }

     const lastEvent = events[events.length - 1];
     if (processedRunRef.current !== lastEvent.runId) {
       processedRunRef.current = lastEvent.runId;
       processedEventCountRef.current = 0;
     }
     if (events.length === processedEventCountRef.current) return;

     const eventSessionId = activeRunSessionId;
     if (eventSessionId && eventSessionId === lastEvent.sessionId) {
        // The event effect can have been queued before an explicit deletion.
        // Read the live registry, not the captured render's session list.
        if (!useAgentStore.getState().sessions.some(session => session.id === eventSessionId)) {
          processedEventCountRef.current = events.length;
          return;
        }
        const firstOrdinal = processedEventCountRef.current;
        const newEvents = events.slice(firstOrdinal);
        if (sessions.some(session => session.id === eventSessionId)) newEvents.forEach((event,offset) => {
          // The stream accepts one run at a time. Never persist a different
          // owner/run as though it occupied one of the current run's slots.
          if (event.sessionId !== eventSessionId || event.runId !== lastEvent.runId) return;
          const ordinal = firstOrdinal+offset;
          const usage=event.type==='token_usage'
            ? recordedProviderUsageAt(events,event,ordinal) : undefined;
          // Do not persist duplicate/unproven metrics in either the cost
          // store or the activity transcript, even if the bridge repeats one.
          if (event.type==='token_usage' && !usage) return;
          const normalizedEvent = normalizeAcceptedAgentEvent(event, ordinal);
          addEvent(eventSessionId, normalizedEvent);

          if (event.type === 'final_answer') {
            addMessage(
              eventSessionId,
              {
                ...createTranscriptMessage('assistant', event.content,
                  hasVerifiedLocalNoteLookupSource('assistant',event.answerSource,event.privateNoteTask,event.content)
                    ? 'verified-note-lookup' : 'agent'),
                taskId: event.taskId,
                conversationScope: event.conversationScope,
                digestSource: !event.privateNoteTask && !event.privateFileTask && event.conversationScope && event.digestSource === 'ordinary-chat/v1' ? 'ordinary-chat/v1' : undefined,
                privateNoteTask: event.privateNoteTask,
                privateFileTask: event.privateFileTask,
                htmlVerbatimReport: showHtmlVerbatimPlainText('assistant',
                  event.answerSource==='verified-note-lookup'?'verified-note-lookup':'agent',
                  event.privateFileTask,event.htmlVerbatimReport,event.content)?true:undefined,
                textVerbatimReport: showHtmlVerbatimPlainText('assistant',
                  event.answerSource==='verified-note-lookup'?'verified-note-lookup':'agent',
                  event.privateFileTask,event.textVerbatimReport,event.content)?true:undefined,
              }
            );
          } else if (event.type === 'error' && event.code === 'permission_denied') {
            addMessage(eventSessionId, createTranscriptMessage('system', event.message, 'diagnostic'));
          } else if (event.type === 'token_usage') {
            if(usage) addCostRecord({ sessionId:eventSessionId, ...usage });
          } else if (event.type === 'breakpoint_hit') {
            const requestId = event.id || `approval_${eventSessionId}_${event.timestamp || Date.now()}`;
            addApprovalRequest({
              id: requestId,
              sessionId: eventSessionId,
              breakpointType: event.breakpointType,
            });
          }
        });

        // Notices share the already-processed event guard above. No raw
        // payload or run/session identifier is sent to the notice store.
        processedEventCountRef.current = events.length;
        if (lastEvent.type === 'final_answer') {
           updateSession(eventSessionId, { status: 'completed', timestamp: Date.now() });
           const updatedEvents = [...(eventsBySession[eventSessionId] || []), normalizeAgentEvent(lastEvent, eventSessionId)];
           if (sessions.some(session => session.id === eventSessionId)) setSummary(eventSessionId, summarizeTranscript(updatedEvents));
           if (!events.some((event,index) => !!recordedProviderUsageAt(events,event,index))) {
             addCostRecord({
               sessionId: eventSessionId,
               ...recordedProviderAt(events,lastEvent),
               promptTokens: activeTaskPayloadRef.current ? estimateTokens(activeTaskPayloadRef.current) : null,
               completionTokens: estimateTokens(lastEvent.content),
               tokenCountBasis: 'task-answer-estimate',
             });
           }
           if (activeTaskId) completeTask(activeTaskId);
           NotificationService.publish('task-completed');
           activeTaskPayloadRef.current = '';
           setActiveRunSessionId(null);
           setActiveTaskId(null);
        } else if (lastEvent.type === 'error') {
           updateSession(eventSessionId, { status: 'failed', timestamp: Date.now() });
           const updatedEvents = [...(eventsBySession[eventSessionId] || []), normalizeAgentEvent(lastEvent, eventSessionId)];
           if (sessions.some(session => session.id === eventSessionId)) setSummary(eventSessionId, summarizeTranscript(updatedEvents));
           if (lastEvent.message === 'Agent was aborted by user.') {
             if (activeTaskId) cancelTask(activeTaskId);
             NotificationService.publish('task-stopped');
           } else {
             if (activeTaskId) failTask(activeTaskId, lastEvent.message);
             NotificationService.publish('task-failed');
           }
           activeTaskPayloadRef.current = '';
           setActiveRunSessionId(null);
           setActiveTaskId(null);
        } else if (lastEvent.type === 'breakpoint_hit') {
           NotificationService.publish('legacy-breakpoint-recorded');
        } else if (lastEvent.type === 'status_change' && (lastEvent.status === 'thinking' || lastEvent.status === 'acting')) {
           updateSession(eventSessionId, { status: 'running', timestamp: Date.now() });
        }
     }
  }, [
    events,
    activeRunSessionId,
    activeTaskId,
    addEvent,
    addMessage,
    addApprovalRequest,
    addCostRecord,
    cancelTask,
    completeTask,
    eventsBySession,
    sessions,
    failTask,
    setSummary,
    updateSession,
  ]);

  const voiceRef=useRef<VoiceInputHandle>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const focusComposer=useCallback((scope:ComposerDraftScope)=>{
    if(!composerDrafts.isCurrent(scope)||useAgentStore.getState().view!=='workspace')return;
    const textarea=textareaRef.current;
    if(!textarea?.isConnected)return;
    textarea.focus();
    textarea.style.height='auto';
    textarea.style.height=`${Math.min(textarea.scrollHeight,200)}px`;
  },[]);
  useEffect(()=>{
    const textarea=textareaRef.current;
    if(!textarea?.isConnected||!composerDrafts.isCurrent(draftScope))return;
    textarea.style.height='auto';
    textarea.style.height=`${Math.min(textarea.scrollHeight,200)}px`;
  },[draftScope,inputValue]);
  useEffect(()=>{
    if(!composerFocus)return;
    const frame=requestAnimationFrame(()=>focusComposer(composerFocus.scope));
    return ()=>cancelAnimationFrame(frame);
  },[composerFocus,focusComposer]);
  useEffect(()=>{
    const onFocus=(event:Event)=>{
      const scope=(event as CustomEvent<{scope?:ComposerDraftScope}>).detail?.scope;
      if(scope)focusComposer(scope);
    };
    window.addEventListener('manus:focus-composer',onFocus);
    return ()=>window.removeEventListener('manus:focus-composer',onFocus);
  },[focusComposer]);

  const handleInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    if(e.currentTarget!==textareaRef.current||!e.currentTarget.isConnected||!composerDrafts.isCurrent(draftScope))return;
    // Preserve the exact live draft owner and explicit system Paste literally.
    if(!setInputValue(e.currentTarget.value))return;
    setQueueRefusal(undefined);
    e.target.style.height = 'auto';
    e.target.style.height = `${Math.min(e.target.scrollHeight, 200)}px`;
  };

  const runQueuedTask = useCallback((requested: Pick<TaskQueueItem, 'id' | 'sessionId' | 'title' | 'payload' | 'historyIsolated' | 'reviewedHistoryRequired'>) => {
     if (isRunning || activeTaskId || activeTaskPayloadRef.current || !canStart() || !useAgentRuntimeStore.getState().ready) return;
     const liveQueue = useTaskQueueStore.getState();
     const task = liveQueue.runnerEnabled ? matchingQueuedTask(liveQueue.tasks, requested) : undefined;
     if (!task) return;
     if(!validQueueHistoryChoice(task.historyIsolated,task.reviewedHistoryRequired)){
       failTask(task.id,'Invalid task history choice. Submit the objective again.');
       return;
     }
     if (typeof task.sessionId!=='string'||uniqueDraftOwner(task.sessionId,useAgentStore.getState().sessions)!==task.sessionId) {
       failTask(task.id, 'The task’s original session no longer exists or is ambiguous.');
       return;
     }

     void executeTask(encodeQueuedRun(task.id, task.payload,task.historyIsolated,task.reviewedHistoryRequired), task.sessionId, () => {
       activeTaskPayloadRef.current = task.payload;
       setCurrentSession(task.sessionId);
       updateSession(task.sessionId, { status: 'running', timestamp: Date.now() });
       setActiveRunSessionId(task.sessionId);
       setActiveTaskId(task.id);
       startTask(task.id);
       addEvent(task.sessionId, {
         id: `event_${Date.now()}_queue_runner_${task.id}`,
         sessionId: task.sessionId,
         type: 'orchestrator_event',
         label: 'Queue Runner',
         detail: `Started queued task: ${task.title}`,
         timestamp: Date.now(),
         success: true,
       });
     });
  }, [
    activeTaskId,
    canStart,
    addEvent,
    executeTask,
    failTask,
    isRunning,
    setCurrentSession,
    startTask,
    updateSession,
  ]);

  useEffect(() => {
    const nextTask = nextReadyQueuedTask(tasks, { runnerEnabled, runnerReady, streamReady, isRunning,
      hasActiveTask: !!activeTaskId || !!activeTaskPayloadRef.current });
    if (nextTask) runQueuedTask(nextTask);
  }, [activeTaskId, isRunning, runQueuedTask, runnerEnabled, runnerReady, streamReady, tasks]);

  useEffect(() => {
    const registered = useAgentStore.getState().sessions;
    registered.forEach(({ id:sessionId, title }) => {
      const messages = messagesBySession[sessionId] || [];
      const timelineEvents = eventsBySession[sessionId] || [];
      const summary = summariesBySession[sessionId];

      if (messages.length === 0 && timelineEvents.length === 0 && !summary) return;

      const content = buildSessionIndexContent(summary, messages, timelineEvents);

      upsertIndexDocument({
        id: `session:${sessionId}`,
        source: 'session',
        title,
        content,
        sessionId,
      });
    });
  }, [eventsBySession, messagesBySession, sessions, summariesBySession, upsertIndexDocument]);

  const selectedMcpDraft=useSyncExternalStore(subscribeSelectedMcpDraft,getSelectedMcpDraft,getSelectedMcpDraft);
  const presetDraft=useRef<Readonly<{scope:ComposerDraftScope;selection:PreparedAgentPreset;command:string}>|null>(null);
  useLayoutEffect(()=>{
    const prior=presetDraft.current;
    if(prior&&(prior.scope!==draftScope||prior.command!==inputValue))presetDraft.current=null;
  },[draftScope,inputValue]);
  const handleSend = (trusted=false) => {
     if(!objective||draftScope.owner!==currentSessionId||!composerDrafts.isCurrent(draftScope)||
        useAgentStore.getState().currentSessionId!==currentSessionId||composerDrafts.snapshot(draftScope).text!==inputValue)return;
     const restriction=freshRestriction(),pending=hasReviewRestriction(restriction),currentOnly=pending&&currentOnlyReviewValid(),wantsReview=pending&&!currentOnly;
     const chosen=wantsReview?reviewedUiRef.current:null,consumePin=chosen?reviewMarker.current:currentOnly?currentOnlyReview.current?.pin:undefined;
     if(wantsReview&&(!trusted||!chosen||chosen.scope!==draftScope||!chosen.approved||!consumePin||!restrictionCurrent(localReviewedStorage(),consumePin)||!reviewedHistory.isReviewCurrent(chosen.view))){retireReviewed();refreshReviewed(n=>n+1);setQueueRefusal({scope:draftScope,message:reviewedHistoryUnavailable});return;}
     if(currentOnly&&!trusted)return;
     if(composerDirectiveProblem(objective,textOnlyTask))return;
     // The displayed primary may change before a key/click handler runs.
     // Do not enqueue a task that necessarily lacks attachment access.
     if (attachmentSubmissionProblem(useSettingsStore.getState().modelConfig.provider,
       attachedFiles.length,!!textOnlyTask,objective) ||
       exactAttachmentSelectionProblem(attachedFiles,objective,!!textOnlyTask))return;
     // Read the actual queue, not a possibly stale render. The store also
     // checks the same capacity synchronously during the insertion below.
     if (!queueHasSubmissionRoom(useTaskQueueStore.getState().tasks)) return;
     if (!memoryNoteDraftMatchesSelection(useAgentStore.getState().currentSessionId, currentSessionId,
       noteDraftRef.current, selectedNote, noteSelectRef.current?.value ?? '')) {
       setNoteNotice('The note selection is not ready. Select the note again or remove it before sending.');
       return;
     }
     const noteForRun = !textOnlyTask ? selectedNote : undefined;
     if(noteForRun && attachedFiles.length) {setNoteNotice(conflictingPrivateSelection);return;}
     if (requestedLocalNoteDigitsField(objective) && !noteForRun) {
       setNoteNotice('Select a memory note and enable tools for an exact local lookup.');
       return;
     }
     let mcpSelection:SelectedMcpDraft|undefined;
     if(requestsSelectedMcp(objective)){
       try{
         if(!trusted||textOnlyTask||noteForRun||attachedFiles.length||useSettingsStore.getState().modelConfig.provider!=='ollama')throw Error(selectedMcpUnavailable);
         const reference=parseSelectedMcp(objective);
         mcpSelection=reference?currentSelectedMcpDraft(reference,draftScope):undefined;
         if(!mcpSelection||mcpSelection.command!==inputValue)throw Error(selectedMcpUnavailable);
       }catch{setQueueRefusal({scope:draftScope,message:selectedMcpUnavailable});return;}
     }
     let presetSelection:PreparedAgentPreset|undefined;
     if(requestsAgentWorkflowPreset(objective)){
       try{
         if(!trusted||textOnlyTask||noteForRun||attachedFiles.length||useSettingsStore.getState().modelConfig.provider!=='ollama')throw Error(workflowPresetInvalid);
         const request=parseAgentWorkflowRequest(objective);if(!request)throw Error(workflowPresetInvalid);
         const fresh=prepareAgentPreset(request),prior=presetDraft.current;
         if(prior&&prior.scope===draftScope&&prior.command===objective){
           if(fresh.raw!==prior.selection.raw)throw Error(workflowPresetUnavailable);
           presetSelection=prior.selection;
         }else presetSelection=fresh;
       }catch(error){setQueueRefusal({scope:draftScope,message:error instanceof Error?error.message:workflowPresetInvalid});return;}
     }
     if (noteForRun && (!isCurrentMemoryNote(noteForRun) || modelConfig.provider !== 'ollama')) {
       setNoteNotice(modelConfig.provider !== 'ollama' ? 'Select a local Ollama model or remove the note.' : memoryNoteUnavailable);
       return;
     }
     const sessionId = currentSessionId || `session_${Date.now()}`;
     const taskPayload = textOnlyTask ?? encodeComposerBrief(buildTaskBrief());
     const attachmentCount = !textOnlyTask && attachedFiles.length ? attachedFiles.length : undefined;
     const taskTitle = mcpSelection?(mcpSelection.selectedTool==='Plugin.runSelectedRecipe'?'Selected local recipe task':mcpSelection.selectedTool==='Browser.readSelectedDocument'?'Selected document task':'Selected local MCP task'):presetSelection?'Selected text workflow task':noteForRun ? 'Selected memory note task' : attachmentCount ? 'Selected file task' : createSessionTitle(objective);
     const shouldRunImmediately = runnerReady && streamReady && canStart() && runnerEnabled && !isRunning && !activeTaskId && !activeTaskPayloadRef.current
       && !useTaskQueueStore.getState().tasks.some(task => task.status === 'queued');
     if(chosen&&(!shouldRunImmediately||!reviewedRead.current()?.ready)){retireReviewed();setQueueRefusal({scope:draftScope,message:reviewedHistoryUnavailable});return;}

     // Reserve an accepted queue record before session, draft, transcript,
     // voice or selected-file/note effects. A refusal leaves them all intact.
     let taskId: string;
     if((!chosen&&!currentOnly&&hasReviewRestriction())||(chosen&&(!consumePin||!restrictionCurrent(localReviewedStorage(),consumePin)))||
        !historyChoiceCurrent()||composerDrafts.snapshot(draftScope).text!==inputValue||!historyChoiceCurrent()){
       if(composerDrafts.isCurrent(draftScope))setQueueRefusal({scope:draftScope,message:'Your history choice or draft changed. Review the composer and send again.'});
       return;
     }
     const historyIsolated=isolateHistory||chosen?true as const:undefined;
     const reviewedHistoryRequired=chosen?true as const:undefined;
     try {
       taskId = enqueueTask({
         sessionId,
         title: taskTitle,
         payload: taskPayload,
         profileId: activeProfile?.id,
         attachmentCount,
         requiresLocalNote: !!noteForRun,
         historyIsolated,reviewedHistoryRequired,
       });
     } catch (error) {
       if (!(error instanceof QueueSubmissionRefusal)) throw error;
       if (composerDrafts.isCurrent(draftScope)) setQueueRefusal({scope:draftScope,
         message:error.reason==='capacity'
           ? 'Your last submission was not queued. Your draft is unchanged; try again when space is available.'
           : error.message});
       return;
     }
     setQueueRefusal(undefined);

     if (!currentSessionId) {
       addSession({
         id: sessionId,
         title: taskTitle,
         status: 'idle',
         timestamp: Date.now(),
         tags: [selectedMode.label, activeProfile?.name || 'Auto Pilot'],
       });
       // Keep the original new-session draft selected until staging succeeds.
     } else {
       updateSession(sessionId, {
         timestamp: Date.now(),
       });
     }

     if(mcpSelection&&(!composerDrafts.isCurrent(draftScope)||composerDrafts.snapshot(draftScope).text!==inputValue||
       !stageSelectedMcp(mcpSelection,sessionId,taskId,currentSessionId))){
       failTask(taskId,selectedMcpUnavailable);setQueueRefusal({scope:draftScope,message:selectedMcpUnavailable});return;
     }
     if(presetSelection&&(!composerDrafts.isCurrent(draftScope)||composerDrafts.snapshot(draftScope).text!==inputValue||
       !stageAgentPreset(presetSelection,sessionId,taskId,currentSessionId))){
       failTask(taskId,workflowPresetUnavailable);
       setQueueRefusal({scope:draftScope,message:workflowPresetUnavailable});return;
     }
     if (noteForRun && !stageMemoryNote(sessionId, taskId, noteForRun)) {
       failTask(taskId, memoryNoteUnavailable);
       if (shouldRunImmediately) updateSession(sessionId, {status:'failed',timestamp:Date.now()});
       setNoteNotice(memoryNoteUnavailable);
       return;
     }
     if (attachmentCount && !stageAttachmentFiles(sessionId, taskId, attachedFiles)) {
       failTask(taskId, attachmentUnavailable);
       if (shouldRunImmediately) updateSession(sessionId, {status:'failed',timestamp:Date.now()});
       setAttachmentDraft(prev=>prev.owner===currentSessionId&&useAgentStore.getState().currentSessionId===currentSessionId?{...prev,notice:attachmentUnavailable}:prev);
       return;
     }
     const composerRecord={...createTranscriptMessage('user',objective,'composer'),taskId,
       privateNoteTask:noteForRun?true as const:undefined,privateFileTask:attachmentCount?true as const:undefined};
     if(chosen){
       if(!reviewedHistory.stage(chosen.view,{sessionId,taskId,objective,payload:taskPayload,historyIsolated:true,reviewedHistoryRequired:true},composerRecord)){
         failTask(taskId,reviewedHistoryUnavailable);retireReviewed();setQueueRefusal({scope:draftScope,message:reviewedHistoryUnavailable});return;}
       // Queue now carries the deny-only marker, but leave the durable draft
       // restriction until the accepted draft is actually consumed.
       retireReviewed();refreshReviewed(n=>n+1);
     }
     if(presetSelection)presetDraft.current=null;
     const consumedInspectionEpoch=retireAttachmentInspection();
     addMessage(sessionId,composerRecord);
     if (!noteForRun && !attachmentCount&&!presetSelection&&!mcpSelection) rememberObjective(objective);
     // This explicit successful submission consumes only its exact original
     // draft, before selecting the newly created session or starting a task.
     // Keyboard Send need not cause an outside click or session change.
     // Retire its pending dictation only after staging succeeds.
     voiceRef.current?.discard();
     setInputValue('');
     if(consumePin){
       const empty=()=>{try{return composerDrafts.isCurrent(draftScope)&&useAgentStore.getState().currentSessionId===sessionId&&
         composerDrafts.snapshot(draftScope).text===''&&!composerDrafts.snapshot(draftScope).issue&&localReviewedStorage()?.getItem(composerDraftKey(sessionId)!)===null;}catch{return false;}};
       if(consumeReviewedDraftRestriction(localReviewedStorage(),consumePin,empty))pendingReviewedSessions.delete(sessionId);
       currentOnlyReview.current=null;refreshReviewed(n=>n+1);
     }
     if(historyIsolationRef.current===draftScope)retireHistoryIsolation();
     setAttachmentDraft({owner:sessionId,files:[],notice:'',inspectionEpoch:consumedInspectionEpoch});
     clearNoteDraft();
     setNoteNotice('');
     setShowBriefPreview(false);
     if(!currentSessionId)setCurrentSession(sessionId);

     if (shouldRunImmediately) {
       runQueuedTask({
         id: taskId,
         sessionId,
         title: taskTitle,
         payload: taskPayload,
         historyIsolated,reviewedHistoryRequired,
       });
     } else {
       addEvent(sessionId, {
         id: `event_${Date.now()}_queue_pending_${taskId}`,
         sessionId,
         type: 'orchestrator_event',
         label: 'Queue Runner',
         detail: !runnerEnabled ? `Queued while auto-run is off: ${taskTitle}` :
           runnerReady && streamReady ? `Queued behind earlier work: ${taskTitle}` : `Queued while the agent starts: ${taskTitle}`,
         timestamp: Date.now(),
       });
     }
  };

  const insertComposerText=useCallback((text:string)=>{
    if(setInputValue(previous=>appendDraftText(previous,text)))requestAnimationFrame(()=>focusComposer(draftScope));
  },[draftScope,setInputValue,focusComposer]);

  const selectedMode = COMMAND_MODES.find(mode => mode.id === activeMode) || COMMAND_MODES[0];
  const selectedContext = CONTEXT_OPTIONS.filter(option => enabledContext.includes(option.id));

  const applyAgentProfile = (profile: AgentProfile) => {
    if (profile.defaultContext.length && !profile.defaultContext.includes('workspace')) {
      if(!forgetFolder())return;
      if(!forgetOutputForContext())return;
    }
    setActiveMode(profile.defaultMode);
    setEnabledContext(profile.defaultContext.length > 0 ? profile.defaultContext : ['workspace']);
  };

  const toggleContext = (id: string) => {
    if (id === 'workspace' && enabledContext.includes(id) && enabledContext.length > 1) {
      if(!forgetFolder())return;
      if(!forgetOutputForContext())return;
    }
    setEnabledContext(prev => {
      if (prev.includes(id)) {
        return prev.length === 1 ? prev : prev.filter(item => item !== id);
      }
      return [...prev, id];
    });
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input=e.currentTarget;
    // Do not read even file metadata from a chooser launched by an old
    // session. Clearing the stale input does not affect a new session.
    if(!acceptsAttachmentPickerResult(input,fileInputRef.current,currentSessionId,useAgentStore.getState().currentSessionId)){
      input.value='';return;
    }
    const files=Array.from(input.files||[]);
    input.value='';
    updateAttachmentSelection(files);
  };

  const buildTaskBrief = (): ComposerBrief => {
    const modeLine = `Mode: ${selectedMode.label} - ${selectedMode.instruction}`;
    const profileLine = activeProfile
      ? `Agent profile: ${activeProfile.name} - ${activeProfile.instructions}`
      : '';
    const contextLines = selectedContext.map(option => `- ${option.label}: ${option.instruction}`);
    const fileLines = attachedFiles.map(file => `- ${file.name} (${Math.max(1, Math.round(file.size / 1024))} KB)`);

    const context = [
      'Manus command brief',
      profileLine,
      modeLine,
      'Enabled context:',
      ...contextLines,
      folder ? 'A read-only workspace is selected for this session. Use Workspace.listFiles or Workspace.readText when the task needs the selected files. With the configured loopback Ollama recipient, Workspace.readLines can read an exact line range and Workspace.findLiteralLines can locate matching line numbers in one selected file, after one-time approval.' : '',
      outputFolder ? 'A desktop output folder is selected. For a requested new .txt file only, propose Workspace.createText with its simple name and text. It requires explicit approvals and cannot overwrite an existing file.' : '',
      attachedFiles.length > 0 ? 'Attached references:' : '',
      ...fileLines,
      attachedFiles.some(isHtmlAttachment) ? 'HTML fragment attachments return only locally extracted plain text after a local-read approval and a second exact-text transfer approval. No raw markup or external resources are loaded.' : '',
      attachedFiles.length > 0 ? ATTACHMENT_COMPOSER_NOTICE : '',
    ].filter(Boolean).join('\n');
    const reviewMode = selectedMode.id === 'review' ? 'Review' : selectedMode.id === 'research' ? 'Research' : undefined;
    return { objective, context, reviewMode, attachmentCount: attachedFiles.length || undefined };
  };

  const textOnlyTask = composerTextOnly(objective, selectedMode.label, attachedFiles.length > 0 || !!selectedNote);
  const reviewedActive=hasReviewRestriction()&&!currentOnlyReviewValid(),activeReviewedUi=reviewedUi?.scope===draftScope?reviewedUi:undefined;
  const readReviewedDraft=():ReviewedDraftState|undefined=>{
    try{const owner=composerDrafts.getScope(),agent=useAgentStore.getState(),settings=useSettingsStore.getState();
      if(!currentSessionId||owner!==draftScope||!composerDrafts.isCurrent(owner)||agent.view!=='workspace'||uniqueDraftOwner(agent.currentSessionId,agent.sessions)!==currentSessionId||
        !reviewMarker.current||reviewMarker.current.session!==currentSessionId||!restrictionCurrent(localReviewedStorage(),reviewMarker.current))return;
      const rawDraft=composerDrafts.snapshot(owner).text;if(rawDraft!==inputValue||!rawDraft.trim()||objective!==rawDraft.trim()||settings.modelConfig.provider!=='ollama')return;
      const access=resolveOllamaEndpointChoice(settings.providerAccessPoints.ollama,settings.modelConfig.baseUrl),tag=selectedOllamaTag(settings.modelConfig.model),saved=savedReviewedRecipient(localStorage);
      if(!access.ok||!tag||!saved)return;const scope=conversationScope([{provider:'ollama',model:tag,baseUrl:access.endpoint}]);if(!scope||scope!==saved.scope)return;
      const text=textOnlyTask?decodeTextOnly(textOnlyTask):undefined,plan=text?selectTeam(text.objective,{composerMode:text.reviewMode}):undefined;
      const eligible=!!textOnlyTask&&!!text&&!text.reviewMode&&!text.omittedAttachments&&!!plan&&!plan.reviewers.length&&plan.objective===text.objective&&
        !attachedFiles.length&&!selectedNote&&!noteDraftRef.current&&!noteSelectRef.current?.value&&attachmentInspectionEpoch.current===attachmentDraft.inspectionEpoch&&noteDraftGeneration.current===noteDraftEpoch&&
        !getSelectedMcpDraft()&&!presetDraft.current&&!requestsSelectedMcp(objective)&&!requestsAgentWorkflowPreset(objective)&&!requestedWorkspaceLiteralCount(objective)&&!requestedLocalNoteDigitsField(objective)&&
        !requestsSelectedMcp(plan.objective)&&!requestsAgentWorkflowPreset(plan.objective)&&!requestedWorkspaceLiteralCount(plan.objective)&&!requestedLocalNoteDigitsField(plan.objective);
      const queue=useTaskQueueStore.getState(),rows=useTranscriptStore.getState().messagesBySession[currentSessionId];if(!eligible||!rows)return;
      const ready=queue.runnerEnabled&&useAgentRuntimeStore.getState().ready&&streamReady&&canStart()&&!isRunning&&!activeTaskId&&!activeTaskPayloadRef.current&&!queue.tasks.some(task=>['queued','running','paused'].includes(task.status));
      return {sessionId:currentSessionId,owner,epoch:reviewedEpoch.current,rawDraft,objective,payload:textOnlyTask!,recipient:scope,rows,eligible,ready};
    }catch{return;}
  };
  useLayoutEffect(()=>{reviewedRead.current=readReviewedDraft;});
  useLayoutEffect(()=>{retireReviewed();},[draftScope,inputValue,selectedMode.label,activeProfile?.id,attachmentDraft.inspectionEpoch,noteDraftEpoch,selectedMcpDraft,retireReviewed]);
  useLayoutEffect(()=>{
    const offDraft=composerDrafts.subscribe(()=>{const view=reviewedHistory.getView();if(view&&!reviewedHistory.isReviewCurrent(view))retireReviewed();
      const current=currentOnlyReview.current;if(current&&(!composerDrafts.isCurrent(current.scope)||composerDrafts.snapshot(current.scope).text!==current.raw)){currentOnlyReview.current=null;retireHistoryIsolation();refreshReviewed(n=>n+1);}});
    const offOwner=useAgentStore.subscribe((next,previous)=>{
      if(next.sessions!==previous.sessions)for(const sid of pendingReviewedSessions)if(!next.sessions.some(r=>r.id===sid))pendingReviewedSessions.delete(sid);
      if(next.view!==previous.view||next.currentSessionId!==previous.currentSessionId||uniqueDraftOwner(next.currentSessionId,next.sessions)!==uniqueDraftOwner(previous.currentSessionId,previous.sessions)){currentOnlyReview.current=null;reviewedHistory.revokeAll();retireReviewed();refreshReviewed(n=>n+1);}
    });
    const offSettings=useSettingsStore.subscribe((n,p)=>{if(n.modelConfig!==p.modelConfig||n.providerAccessPoints!==p.providerAccessPoints){reviewedHistory.revokeAll();retireReviewed();}});
    const offDigest=subscribeDigestSettings(()=>{reviewedHistory.revokeAll();retireReviewed();refreshReviewed(n=>n+1);});
    const offTranscript=useTranscriptStore.subscribe((next,previous)=>{const owner=useAgentStore.getState().currentSessionId;
      if(owner&&next.messagesBySession[owner]!==previous.messagesBySession[owner]){reviewedHistory.observeTranscript(owner,next.messagesBySession[owner]??[]);if(reviewedUiRef.current&&reviewedHistory.getView()!==reviewedUiRef.current.view)retireReviewed();}});
    return()=>{offDraft();offOwner();offSettings();offDigest();offTranscript();reviewedHistory.revokeAll();currentOnlyReview.current=null;reviewMarker.current=null;reviewedRead.current=()=>undefined;};
  },[retireReviewed]);
  const reviewOwnerCurrent=()=>!!currentSessionId&&composerDrafts.isCurrent(draftScope)&&useAgentStore.getState().currentSessionId===currentSessionId&&uniqueDraftOwner(currentSessionId,useAgentStore.getState().sessions)===draftScope.owner;
  const reviewAction=(e:React.MouseEvent<HTMLButtonElement>,label:string)=>e.nativeEvent.isTrusted&&!document.hidden&&document.hasFocus()&&e.currentTarget.isConnected&&e.target instanceof Node&&e.currentTarget.contains(e.target)&&e.currentTarget.textContent===label&&reviewOwnerCurrent();
  const openReviewed=(e:React.MouseEvent<HTMLButtonElement>)=>{if(!reviewAction(e,'Review older turns'))return;pendingReviewedSessions.add(currentSessionId!);currentOnlyReview.current=null;retireHistoryIsolation();retireReviewed();refreshReviewed(n=>n+1);
    const storage=localReviewedStorage(),pin=beginReviewedDraftRestriction(storage,currentSessionId!,draftScope.generation);
    if(!storage||!pin){setQueueRefusal({scope:draftScope,message:'Could not safely save the restrictive draft choice. Use only this message or review again.'});return;}
    reviewMarker.current=pin;
    const view=reviewedHistory.open({read:()=>reviewedRead.current(),storage});if(!view){retireReviewed();setQueueRefusal({scope:draftScope,message:reviewedHistoryUnavailable});return;}
    const ui={scope:draftScope,view,approved:0};reviewedUiRef.current=ui;setReviewedUi(ui);setQueueRefusal(undefined);};
  const declineReviewed=()=>{if(!reviewOwnerCurrent())return;const pin=freshRestriction();if(!pin)return;
    currentOnlyReview.current={scope:draftScope,raw:composerDrafts.snapshot(draftScope).text,pin};retireReviewed();refreshReviewed(n=>n+1);historyIsolationRef.current=draftScope;setHistoryIsolationScope(draftScope);};
  const directiveProblem = composerDirectiveProblem(objective,textOnlyTask);
  const attachmentProblem = attachmentSubmissionProblem(modelConfig.provider, attachedFiles.length, !!textOnlyTask, objective)
    || exactAttachmentSelectionProblem(attachedFiles,objective,!!textOnlyTask);
  const queueProblem = queueHasSubmissionRoom(tasks) ? undefined : queueCapacityMessage;
  const submissionProblem = directiveProblem || attachmentProblem || queueProblem || (reviewedActive&&!activeReviewedUi?.approved?reviewedHistoryUnavailable:undefined);
  const queueNotice = queueProblem || (queueRefusal?.scope === draftScope ? queueRefusal.message : undefined);
  // The helper is an explicit editable draft action, never a file read,
  // task submission, approval, or transfer. Preserve even whitespace drafts.
  const exactDraftRequest = draftScope.owner===currentSessionId && !textOnlyTask
    ? exactAttachmentDraftRequest(attachedFiles, scopedDraft, modelConfig.provider, !!selectedNote, selectedMode.label)
    : undefined;
  const draftExactAttachment = (button: HTMLButtonElement) => {
    if(!exactDraftRequest || !button.isConnected || draftScope.owner!==currentSessionId
      || useAgentStore.getState().currentSessionId!==currentSessionId
      || !composerDrafts.isCurrent(draftScope) || composerDrafts.snapshot(draftScope)!==scopedDraft) return;
    if(exactAttachmentDraftRequest(attachedFiles, scopedDraft, useSettingsStore.getState().modelConfig.provider,
      !!noteDraftRef.current || !!noteSelectRef.current?.value, selectedMode.label)!==exactDraftRequest) return;
    // Compare the stored empty draft too, so a newer saved draft or failed
    // storage write cannot erase the user's words. No File capability is used.
    const result = composerDrafts.appendReviewed(draftScope, scopedDraft, exactDraftRequest, new AbortController().signal);
    if(result==='applied') requestAnimationFrame(()=>focusComposer(draftScope));
    else if(composerDrafts.isCurrent(draftScope) && useAgentStore.getState().currentSessionId===currentSessionId) {
      setAttachmentDraft(previous=>previous.owner===currentSessionId
        ? {...previous, notice:'The draft changed or could not be saved. No exact-text request was inserted.'} : previous);
    }
  };
  const currentBrief = !objective ? '' : textOnlyTask
    ? `Text-only request (tools disabled)
User objective:
${objective}` +
      (attachedFiles.length || selectedNote ? '\n\nAttachment contents will not be available in this request.' : '')
    : renderComposerBrief(buildTaskBrief());

  const rememberObjective = (text: string) => {
    const item: RecentObjective = {
      id: `objective_${Date.now()}`,
      text,
      mode: selectedMode.label,
      createdAt: Date.now(),
    };
    setRecentObjectives(prev => [
      item,
      ...prev.filter(existing => existing.text !== text),
    ].slice(0, 6));
  };

  const copyOwnedText = async (text:string, kind:'brief'|'transcript', button:HTMLButtonElement, stillCurrent=()=>true) => {
    const scope=draftScope;
    if(!button.isConnected||!ownsWorkspaceCopy(scope)||!stillCurrent())return;
    const epoch=++copyEpoch.current;
    const owns=()=>copyEpoch.current===epoch && button.isConnected && ownsWorkspaceCopy(scope) && stillCurrent();
    if(!owns())return;
    setCopyFeedback(null);
    const result=await copyScopedText(text,owns);
    if(result==='stale'||!owns())return;
    setCopyFeedback({scope,kind,result});
    if(result==='copied')setTimeout(()=>{
      if(copyEpoch.current===epoch)setCopyFeedback(null);
    },1600);
  };

  const copyBrief = (event:React.MouseEvent<HTMLButtonElement>) => {
    if (!currentBrief) return;
    void copyOwnedText(currentBrief,'brief',event.currentTarget);
  };

  const refineObjective = () => {
    const base = inputValue.trim();
    const contextSummary = selectedContext.map(option => option.label).join(', ');
    const objective = base || 'Describe the task here.';
    const refined = [
      objective,
      '',
      'Success criteria:',
      '- Deliver a working implementation, not only a proposal.',
      '- Keep changes scoped to the relevant files and existing patterns.',
      '- Verify with the strongest available local checks.',
      '',
      `Execution mode: ${selectedMode.label}`,
      `Use context: ${contextSummary}`,
    ].join('\n');
    if(setInputValue(refined))requestAnimationFrame(()=>focusComposer(draftScope));
  };

  const clearComposer = () => {
    if(!setInputValue(''))return;
    if(historyIsolationRef.current===draftScope)retireHistoryIsolation();
    // Explicit Clear consumes the existing draft even in the same session.
    voiceRef.current?.discard();
    setAttachmentDraft({ owner: currentSessionId, files: [], notice: '', inspectionEpoch:retireAttachmentInspection() });
    clearNoteDraft();
    setNoteNotice('');
    setShowBriefPreview(false);
  };

  const handleAbort = () => {
    // Wait for the cancellation acknowledgement for this exact run before
    // marking the task cancelled or opening the next queue slot.
    outputPick.current?.invalidate();
    if (activeTaskId) void abort();
  };

  useEffect(() => {
    if (activeRunSessionId && !sessions.some(session => session.id === activeRunSessionId)) void abort();
  }, [activeRunSessionId, sessions, abort]);

  const exportCurrentTranscript = (event:React.MouseEvent<HTMLButtonElement>) => {
    const selected = captureCurrentTranscript(draftScope, activeSessionId);
    if (!selected) return;
    const markdown = transcriptText(selected.data, 'markdown');
    void copyOwnedText(markdown,'transcript',event.currentTarget,selected.isCurrent);
  };

  const persistedMappedMessages = persistedMessages.map((m, i) => ({
    id: m.id ?? `persist-${i}`,
    role: (m.role === 'system' || m.role === 'tool' ? 'assistant' : m.role) as 'user' | 'assistant',
    content: m.content,
    timestamp: m.created_at,
    source: undefined,
    privateNoteTask: undefined,
    htmlVerbatimReport: undefined,
    textVerbatimReport: undefined,
    readAloudCandidate: undefined,
  }));
  const mappedMessages = Array.from(
    new Map(
      [...persistedMappedMessages, ...transcriptMessages.map((m) => ({
        id: m.id,
        role: (m.role === 'system' ? 'assistant' : m.role) as 'user' | 'assistant',
        content: m.content,
        timestamp: m.timestamp,
        // A system message is rendered as assistant for layout only; it
        // cannot acquire provenance from the mapped presentation role.
        source: m.source === 'verified-note-lookup'
          && !hasVerifiedLocalNoteLookupSource(m.role,m.source,m.privateNoteTask,m.content) ? undefined : m.source,
        privateNoteTask: m.privateNoteTask,
        htmlVerbatimReport: showHtmlVerbatimPlainText(m.role,m.source,m.privateFileTask,m.htmlVerbatimReport,m.content)?true as const:undefined,
        textVerbatimReport: showHtmlVerbatimPlainText(m.role,m.source,m.privateFileTask,m.textVerbatimReport,m.content)?true as const:undefined,
        readAloudCandidate: ordinaryReadAloudAnswer(m)?true as const:undefined,
      }))].map((message) => [message.id, message])
    ).values()
  ).sort((a, b) => a.timestamp - b.timestamp);

  return (
    <div className="workspace-stage h-full flex flex-col bg-bg-primary relative overflow-hidden">
      {/* Session Header */}
      <div className="h-14 border-b border-border-subtle flex items-center justify-between px-6 bg-bg-primary/50 backdrop-blur-xl z-20">
        <div className="flex items-center gap-4">
          <div className="group relative">
            <h2 className="text-sm font-semibold text-text-primary select-none" title={displayTitle}>
              {displayTitle}
            </h2>
          </div>
          <div className="flex items-center gap-1">
            {flags.enableActivityDashboard && (
              <button
                onClick={onShowActivity}
                className="p-1.5 text-text-tertiary hover:text-text-secondary hover:bg-hover-overlay rounded-lg transition-all"
                title="Activity Dashboard"
              >
                <BarChart3 size={14} />
              </button>
            )}
            {flags.enablePromptLibrary && (
              <button
                onClick={onShowPromptLibrary}
                className="p-1.5 text-text-tertiary hover:text-text-secondary hover:bg-hover-overlay rounded-lg transition-all"
                title="Prompt Library"
              >
                <BookOpen size={14} />
              </button>
            )}
            {flags.enableSessionTemplates && (
              <button
                onClick={onShowTemplates}
                className="p-1.5 text-text-tertiary hover:text-text-secondary hover:bg-hover-overlay rounded-lg transition-all"
                title="Session Templates"
              >
                <LayoutTemplate size={14} />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="w-64">
            <TokenUsageDashboard sessionId={currentSessionId} />
          </div>
          <button
            onClick={() => setShowOperations((value) => !value)}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
              showOperations
                ? 'border-accent-purple/30 bg-accent-purple/10 text-accent-purple'
                : 'border-border-subtle bg-bg-secondary/60 text-text-tertiary hover:border-accent-purple/30 hover:text-text-secondary'
            }`}
            title="Operations Center"
            type="button"
          >
            <BarChart3 size={13} />
            Ops
          </button>
          <button
            onClick={exportCurrentTranscript}
            disabled={!activeSessionId || !transcriptMessages.some(message => message.role === 'user' || message.role === 'assistant')}
            className="flex items-center gap-1.5 rounded-lg border border-border-subtle bg-bg-secondary/60 px-2.5 py-1.5 text-[11px] font-medium text-text-tertiary transition-colors hover:border-accent-purple/30 hover:text-text-secondary disabled:cursor-not-allowed disabled:opacity-40"
            title="Copy saved chat as Markdown, including visible file or note answers"
            type="button"
          >
            <FileDown size={13} />
            {copiedTranscript ? 'Copied' : transcriptCopyFailed ? 'Copy failed' : 'Export'}
          </button>
          <div className={`flex items-center gap-2 px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-widest border transition-all ${
            status === 'thinking' ? 'bg-accent-purple/10 border-accent-purple/30 text-accent-purple animate-pulse' :
            status === 'acting' ? 'bg-accent-teal/10 border-accent-teal/30 text-accent-teal' :
            'bg-bg-tertiary border-border-subtle text-text-tertiary'
          }`}>
            {status}
          </div>
          {displayRunning && (
            <button
              onClick={handleAbort}
              className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-1 text-xs font-bold uppercase tracking-widest text-red-400 transition-colors hover:bg-red-500/20 hover:text-red-300"
              type="button"
            >
               Abort
            </button>
          )}
        </div>
      </div>

      {/* Pinned Messages */}
      {flags.enablePinnedMessages && (
        <PinnedMessages key={activeSessionId ?? 'no-session'} controller={messagePins} owner={activeSessionId} />
      )}

      {/* Message Search */}
      {flags.enableMessageSearch && (
        <MessageSearch
          onSearch={(query) => {
            return mappedMessages
              .filter(m => m.content.toLowerCase().includes(query.toLowerCase()))
              .map((m, i) => ({ messageId: m.id, content: m.content, index: i }));
          }}
        />
      )}

      {/* The queue/timeline and chat share the space left after the header
          and composer. Bound the details against this actual middle height,
          so a growing timeline cannot consume the conversation's viewport. */}
      <div className="min-h-0 min-w-0 flex flex-1 flex-col overflow-hidden">
      <div role="region" aria-label="Run details" tabIndex={0}
        className="min-h-0 shrink-0 overflow-y-auto overscroll-contain"
        style={{maxHeight:'min(35vh, calc(100% - min(12rem, 55%)))'}}>
      {showOperations && (
        <AgentOperationsPanel
          activeSessionId={activeSessionId}
          onClose={() => setShowOperations(false)}
        />
      )}

      <TaskQueuePanel
        currentSessionId={activeSessionId}
        onCancelRunningTask={task => { if (activeTaskId === task.id && activeRunSessionId === task.sessionId) handleAbort(); }}
      />

      {activeSessionId && (transcriptEvents.length > 0 || currentSummary) && (
        <RunTimeline key={activeSessionId} events={transcriptEvents} summary={currentSummary} />
      )}

      </div>

      {/* Message Feed */}
      {mappedMessages.length === 0 && !displayRunning ? (
        <WorkspaceStartPanel
          onUsePrompt={insertComposerText}
          onShowPromptLibrary={onShowPromptLibrary}
          onShowTemplates={onShowTemplates}
          activeMode={activeMode}
          onModeChange={setActiveMode}
          enabledContext={enabledContext}
          onToggleContext={toggleContext}
          recentObjectives={recentObjectives}
        />
      ) : (
        <>
          {displayRunning && (
            <div className="border-b border-border-subtle bg-bg-secondary/40 px-6 py-3">
              <div className="mx-auto flex max-w-4xl items-center gap-3 text-xs text-text-secondary">
                <Sparkles size={14} className="text-accent-purple shrink-0" />
                <span className="font-medium text-text-primary">
                  {agentStatus === 'acting' ? 'Acting' : agentStatus === 'thinking' ? 'Thinking' : 'Working'}
                </span>
                <span className="min-w-0 truncate text-text-tertiary">
                  {currentThought || 'Preparing the next agent step'}
                </span>
              </div>
            </div>
          )}
          <MessageFeed
            key={activeSessionId === null ? 'no-session' : 'session:' + activeSessionId}
            messages={mappedMessages}
            ownerSessionId={activeSessionId}
            readAloud={readAloud}
            pins={messagePins}
            pinSessionId={activeSessionId}
            pinRecords={transcriptMessages}
            isLoading={status === 'thinking' || status === 'acting'}
          />
        </>
      )}
      </div>

      {/* Task Input Area */}
      <div className="flex max-h-[45%] shrink-0 flex-col overflow-hidden p-6 pt-0 bg-gradient-to-t from-bg-primary via-bg-primary to-transparent z-10 w-full max-w-4xl mx-auto relative">
        <div className="glass flex min-h-0 flex-col rounded-2xl p-4 shadow-2xl relative overflow-hidden group/input border-border-subtle focus-within:border-accent-purple/40 transition-all duration-300"
          onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
          onDrop={event => {
            if (!event.dataTransfer.files.length) return;
            event.preventDefault();
            event.stopPropagation();
            if(!event.currentTarget.isConnected||useAgentStore.getState().currentSessionId!==currentSessionId)return;
            updateAttachmentSelection(Array.from(event.dataTransfer.files));
          }}>
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[linear-gradient(135deg,rgba(124,58,237,0.14),rgba(13,148,136,0.09),rgba(245,158,11,0.08))] opacity-0 group-focus-within/input:opacity-100 transition-opacity" />

          <input
            key={attachmentPickerKey(currentSessionId)}
            ref={fileInputRef}
            type="file"
            multiple
            accept={ATTACHMENT_EXTENSIONS}
            aria-label="Attach text files"
            onChange={handleFileSelect}
            className="hidden"
          />

          {/*
            The composer used to stack five chip rows (profile, modes, actions,
            context + quick actions, attachments) above a one-line textarea,
            costing ~38% of a 900px viewport. Behaviour-affecting state — mode
            and context — stays visible; one-off actions and the profile picker
            move behind an "Options" disclosure that remembers its state.
          */}
          {/* Scroll optional controls, not the text field and Send button. */}
          <div className="relative mb-3 flex min-h-0 flex-col gap-2 overflow-y-auto overscroll-contain border-b border-border-subtle/70 pb-3 pr-1 [&>*]:shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border-subtle bg-bg-secondary/50 p-1">
                {COMMAND_MODES.map((mode) => (
                  <button
                    key={mode.id}
                    onClick={() => setActiveMode(mode.id)}
                    className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-all ${
                      activeMode === mode.id
                        ? 'bg-text-primary text-bg-primary shadow-sm'
                        : 'text-text-tertiary hover:bg-hover-overlay hover:text-text-secondary'
                    }`}
                    title={mode.instruction}
                    type="button"
                  >
                    <mode.icon size={13} />
                    {mode.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <div className="flex items-center gap-2 text-[10px] font-medium uppercase tracking-wider text-text-tertiary">
                  <span>{wordCount} words</span>
                  <span className="h-1 w-1 rounded-full bg-text-tertiary/40" />
                  <span>{inputValue.length} chars</span>
                </div>
                <button
                  onClick={() => setShowComposerOptions(value => !value)}
                  aria-expanded={showComposerOptions}
                  className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                    showComposerOptions
                      ? 'border-accent-purple/40 bg-accent-purple/10 text-accent-purple'
                      : 'border-border-subtle bg-bg-secondary/60 text-text-tertiary hover:border-accent-purple/30 hover:text-text-secondary'
                  }`}
                  type="button"
                >
                  <SlidersHorizontal size={13} />
                  Options
                  <ChevronDown
                    size={12}
                    className={`transition-transform ${showComposerOptions ? 'rotate-180' : ''}`}
                  />
                </button>
              </div>
            </div>

            <ComposerModelStatus scope={draftScope} />

            <div role="group" aria-label="Composer context guidance" aria-describedby="composer-context-hint"
              className="flex flex-wrap items-center gap-1.5">
              {CONTEXT_OPTIONS.map((option) => {
                const isEnabled = enabledContext.includes(option.id);
                const isLocked = isEnabled && enabledContext.length === 1;
                return (
                  <button
                    key={option.id}
                    onClick={() => toggleContext(option.id)}
                    aria-pressed={isEnabled}
                    disabled={isLocked}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors disabled:cursor-not-allowed ${
                      isEnabled
                        ? 'border-accent-teal/40 bg-accent-teal/10 text-text-secondary'
                        : 'border-border-subtle bg-bg-secondary/60 text-text-tertiary hover:border-accent-purple/30 hover:text-text-secondary'
                    }`}
                    title={isLocked ? 'Choose another context before turning this one off.' : option.instruction}
                    type="button"
                  >
                    <option.icon size={13} className={isEnabled ? 'text-accent-teal' : undefined} />
                    {option.label}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
              <p id="composer-context-hint" className="text-[10px] text-text-tertiary">
                Context guides the brief without granting tools. Keep at least one selected.
              </p>
              <button type="button" key={draftScope.generation} ref={historyIsolationButton} aria-pressed={isolateHistory}
                aria-describedby={isolateHistory?'composer-history-choice':undefined}
                disabled={!composerDrafts.isCurrent(draftScope)}
                title="Exclude earlier chat from the next task and its retries only"
                className={'rounded border px-1.5 py-0.5 text-[10px] font-medium '+(isolateHistory
                  ?'border-accent-teal/40 bg-accent-teal/10 text-text-secondary'
                  :'border-border-subtle text-text-tertiary hover:text-text-secondary')+' disabled:opacity-40'}
                onClick={toggleHistoryIsolation}>Use only this message</button>
              <button type="button" className="rounded border border-border-subtle px-1.5 py-0.5 text-[10px] text-text-secondary disabled:opacity-40"
                disabled={!textOnlyTask||!currentSessionId||modelConfig.provider!=='ollama'||!!attachedFiles.length||!!selectedNote||!!selectedMcpDraft||!runnerReady||!streamReady||!runnerEnabled||!!isRunning||!!activeTaskId||tasks.some(t=>['queued','running','paused'].includes(t.status))}
                title="Review eligible older excerpts locally for a direct text-only request. No model is contacted until Send." onClick={openReviewed}>Review older turns</button>
              {reviewedActive&&<div role="status" className="basis-full text-xs text-text-secondary">
                {activeReviewedUi?.approved?'Only this message + '+activeReviewedUi.approved+' reviewed older turn(s) · text-only':'Review required or expired. Review again, or use only this message.'}</div>}
              {activeReviewedUi&&!activeReviewedUi.approved&&<ReviewedOlderHistoryChooser view={activeReviewedUi.view} coordinator={reviewedHistory}
                onConfirmed={(view,count)=>{const live=reviewedUiRef.current;if(!reviewOwnerCurrent()||live?.view!==view||live.scope!==draftScope||reviewedHistory.selectedCount(view)!==count){retireReviewed();return;}
                  const next={...live,approved:count};reviewedUiRef.current=next;setReviewedUi(next);}} onDeclined={declineReviewed} onExpired={retireReviewed}/>}
              {isolateHistory&&!reviewedActive&&<p id="composer-history-choice" role="status" className="basis-full text-[10px] text-text-tertiary">
                Earlier chat will not be sent with this task or its retries. Later ordinary tasks may still use this conversation.
                Current text, selected inputs and normal tool approvals are unchanged.
              </p>}
            </div>

            <AnimatePresence initial={false}>
              {showComposerOptions && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.18 }}
                  className="overflow-hidden"
                >
                  <div className="flex flex-col gap-2 pt-1">
                    <AgentProfileSelector onProfileApplied={applyAgentProfile} />

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          onClick={refineObjective}
                          className="flex items-center gap-1.5 rounded-lg border border-border-subtle bg-bg-secondary/60 px-2.5 py-1.5 text-[11px] font-medium text-text-tertiary transition-colors hover:border-accent-purple/30 hover:text-text-secondary"
                          type="button"
                        >
                          <Wand2 size={13} className="text-accent-purple" />
                          Refine
                        </button>
                        <button
                          onClick={() => setShowBriefPreview(true)}
                          disabled={!objective}
                          className="flex items-center gap-1.5 rounded-lg border border-border-subtle bg-bg-secondary/60 px-2.5 py-1.5 text-[11px] font-medium text-text-tertiary transition-colors hover:border-accent-purple/30 hover:text-text-secondary disabled:cursor-not-allowed disabled:opacity-40"
                          type="button"
                        >
                          <Eye size={13} className="text-cyan-400" />
                          Preview Brief
                        </button>
                        <button
                          onClick={copyBrief}
                          disabled={!objective}
                          className="flex items-center gap-1.5 rounded-lg border border-border-subtle bg-bg-secondary/60 px-2.5 py-1.5 text-[11px] font-medium text-text-tertiary transition-colors hover:border-accent-purple/30 hover:text-text-secondary disabled:cursor-not-allowed disabled:opacity-40"
                          type="button"
                        >
                          {copiedBrief ? <Check size={13} className="text-accent-teal" /> : <Copy size={13} className="text-amber-300" />}
                          {copiedBrief ? 'Copied' : briefCopyFailed ? 'Copy failed' : 'Copy Brief'}
                        </button>
                        {QUICK_ACTIONS.slice(0, 3).map((action) => (
                          <button
                            key={action.label}
                            onClick={() => insertComposerText(action.prompt)}
                            className="hidden items-center gap-1.5 rounded-lg border border-border-subtle bg-bg-secondary/60 px-2.5 py-1.5 text-[11px] font-medium text-text-tertiary transition-colors hover:border-accent-purple/30 hover:text-text-secondary lg:flex"
                            title={action.label}
                            type="button"
                          >
                            <action.icon size={13} className={action.color} />
                            {action.label}
                          </button>
                        ))}
                      </div>
                      <button
                        onClick={clearComposer}
                        disabled={!inputValue.trim() && attachedFiles.length === 0 && !selectedNote}
                        className="flex items-center gap-1.5 rounded-lg border border-border-subtle bg-bg-secondary/60 px-2.5 py-1.5 text-[11px] font-medium text-text-tertiary transition-colors hover:border-red-400/30 hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-40"
                        type="button"
                      >
                        <RotateCcw size={13} />
                        Clear
                      </button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="flex flex-wrap items-center gap-2 text-xs text-text-tertiary">
              <WindowPreview key={currentSessionId ?? "no-session"} ownerSessionId={currentSessionId} />
              <SelectedPngReview key={"png:" + (currentSessionId ?? "no-session")} ownerSessionId={currentSessionId} />
              <input key={folderPickerGeneration} ref={folderInputRef} aria-label="Select workspace folder" type="file" multiple
                {...{ webkitdirectory: '' }} className="hidden" onChange={chooseFolder} />
              <button type="button" className="flex items-center gap-1 rounded border border-border-subtle px-2 py-1 hover:text-text-primary"
                onClick={openFolderPicker}
                title="Select one folder for read-only access in this session. Approved reads may send file text to your configured model.">
                <FolderOpen size={14} />{folder ? 'Change workspace folder' : 'Choose workspace folder'}
              </button>
              {folder && <>
                <span>{folder.label} · {folder.files.size} eligible text {folder.files.size === 1 ? 'file' : 'files'} · read only</span>
                <button type="button" className="underline" onClick={()=>forgetFolder(true)}>Disconnect folder</button>
                {/* Only bounded relative path keys reach the list. Its
                    separate reviewed count objective owns the current
                    chooser/selection generations, not file contents. */}
                <WorkspaceEligibleFiles key={folder.id} paths={[...folder.files.keys()]} draft={{
                  scope:draftScope,grantId:folder.id,
                  revision:`${folderPickerGeneration}/${attachmentDraft.inspectionEpoch}/${noteDraftEpoch}`,
                  ready:enabledContext.includes('workspace')&&attachedFiles.length===0&&!selectedNote,
                  controlsCurrent:countDraftControlsCurrent,
                  current:()=>countDraftControlsCurrent()&&getWorkspace(currentSessionId)===folder
                }} />
              </>}
              {folderFeedback && <span role="status">{folderFeedback}</span>}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-text-tertiary">
              {desktopOutput ? <>
                <button type="button" ref={outputPickerControl} disabled={choosingOutput||isRunning||!!activeTaskId} onClick={event=>void pickOutput(event)}
                  title={outputFolder ? 'Changing folders disconnects the previous output folder, even if you cancel.' : 'Choose a folder for new text files only.'}
                  className="flex items-center gap-1 rounded border border-border-subtle px-2 py-1 hover:text-text-primary disabled:opacity-50">
                  <FolderOpen size={14} />{outputFolder ? 'Change output folder' : 'Choose output folder'}
                </button>
                {outputFolder && <>
                  <span className="break-all">{outputFolder.target} · create new .txt only</span>
                  <button type="button" className="underline" onClick={event=>void forgetOutput(event)}>Disconnect output folder</button>
                </>}
              </> : <span>Browser workspace is read-only. Open the desktop app to create files.</span>}
              {outputNotice && <span role="status">{outputNotice}</span>}
            </div>
            {selectedMcpDraft&&selectedMcpDraft.scope===draftScope&&selectedMcpDraft.command===inputValue&&
              <div className="flex flex-wrap items-center gap-2 text-xs text-text-tertiary">
                <span>{selectedMcpDraft.selectedTool==='Plugin.runSelectedRecipe'?'Selected recipe: ':selectedMcpDraft.selectedTool==='Browser.readSelectedDocument'?'Selected document: ':'Selected local MCP tool: '}{selectedMcpDraft.toolName}. Recipient: {selectedMcpDraft.recipient}. {selectedMcpDraft.selectedTool==='Plugin.runSelectedRecipe'?'Only the opaque reference goes to the model. Send to review the local run; its input and output are not sent to the model.':'Send to review the exact call and later the result transfer separately.'}</span>
                <button type="button" onClick={event=>{if(event.nativeEvent.isTrusted){discardSelectedMcpDraft(selectedMcpDraft);
                  if(composerDrafts.isCurrent(draftScope)&&composerDrafts.snapshot(draftScope).text===selectedMcpDraft.command)setInputValue('');}}}
                  className="rounded border border-border-subtle px-2 py-1">{selectedMcpDraft.selectedTool==='Plugin.runSelectedRecipe'?'Remove selected recipe task':selectedMcpDraft.selectedTool==='Browser.readSelectedDocument'?'Remove selected document task':'Remove selected MCP task'}</button>
              </div>}
            <AgentWorkflowPresetTask scope={draftScope} ready={modelConfig.provider==='ollama'&&!inputValue&&!attachedFiles.length&&!selectedNote&&!textOnlyTask}
              onPrepared={(selection,command)=>{presetDraft.current=Object.freeze({scope:draftScope,selection,command});
                requestAnimationFrame(()=>focusComposer(draftScope));}}/>
            {(availableNotes.length > 0 || selectedNote) && <div className="flex flex-wrap items-center gap-2 text-xs text-text-tertiary">
              <label className="flex min-w-0 items-center gap-2">Attach a memory note
                <select key={`${currentSessionId ?? 'draft'}:${notePickerRevision}`} ref={noteSelectRef}
                  aria-label="Attach a memory note" disabled={modelConfig.provider !== 'ollama'}
                  className="max-w-[15rem] min-w-0 rounded border border-border-subtle bg-bg-primary px-2 py-1"
                  value={validNote ? selectedNote?.id ?? '' : ''}
                  onInput={event => updateNoteSelection(event.currentTarget)}
                  onChange={event => updateNoteSelection(event.currentTarget)}>
                  <option value="">No note selected</option>
                  {availableNotes.map(note => <option key={note.id} value={note.id}>{note.title}</option>)}
                </select>
              </label>
              {selectedNote && <button type="button" className="underline" onClick={() => {clearNoteDraft();setNoteNotice('');}}>Remove selected note</button>}
              <MemoryNoteFinder scope={draftScope} />
              <span>{textOnlyTask ? 'Text-only mode does not read notes.' : modelConfig.provider !== 'ollama'
                ? 'Configured loopback Ollama is required.'
                : requestedLocalNoteDigitsField(objective)
                  ? 'The loopback service proposes the read. For this explicit local lookup, the verified note text is not sent back to the model.'
                  : 'Model reports require approval for the configured loopback Ollama recipient. ' + LOOPBACK_READ_DISCLOSURE}</span>
              {selectedNote && validNote && !textOnlyTask && modelConfig.provider === 'ollama' &&
                <span>For an app-verified exact digit field, try: “Look up the exact invoice number locally without model reporting. Reply with only the digits.”</span>}
              {selectedNote && !validNote && <span role="status">The selected note changed. Select it again or remove it.</span>}
            </div>}
            {unavailableNoteCount > 0 && <p role="status" className="text-xs text-text-tertiary">
              {unavailableNoteCount} saved memory {unavailableNoteCount === 1 ? 'note is' : 'notes are'} not eligible for task attachment.
              Edit in Settings → Memory &amp; Storage to meet the attachment format and byte limits.
            </p>}
            {noteNotice && <p role="status" className="text-xs text-text-tertiary">{noteNotice}</p>}
            {taskNotes.length > 0 && <div className="flex flex-wrap items-center gap-2 text-xs text-text-tertiary">
              <span>Memory notes selected for queued or running tasks:</span>
              {taskNotes.map(({task,note}) => <button key={task.id} type="button" className="underline hover:text-red-300"
                title="Revoke this task's note selection; text already shared cannot be recalled"
                onClick={() => {revokeTaskMemoryNote(task.sessionId,task.id,note.reference);refreshAttachmentAccess(n => n + 1);}}>
                Revoke note: {note.title}
              </button>)}
            </div>}
            {draftIssue && <p role="status" className="text-xs text-amber-300">{draftIssue}</p>}
            {attachmentNotice && <p role="status" className="text-xs text-text-tertiary">{attachmentNotice}</p>}
            {attachedFiles.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-text-tertiary" role={attachmentProblem ? 'status' : undefined}>
                  {attachmentProblem || (textOnlyTask ? 'Text-only mode does not read attachments.' :
                    (attachedFiles.some(isHtmlAttachment) ? 'HTML fragments require local extraction and a separate exact-text transfer approval. ' : '') +
                    'Each read requires approval for the configured loopback Ollama recipient. ' + LOOPBACK_READ_DISCLOSURE)}
                </span>
                {exactDraftRequest && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button type="button" className="rounded-lg border border-border-subtle bg-bg-primary/70 px-2.5 py-1 text-xs text-text-secondary transition-colors hover:text-text-primary"
                      onClick={event=>draftExactAttachment(event.currentTarget)}>Draft exact-text request</button>
                    <span className="text-xs text-text-tertiary">Only fills the empty draft. Send and read approvals are separate.</span>
                  </div>
                )}
                {attachedFiles.map((file, index) => (
                  <button
                    key={`${file.name}-${index}`}
                    onClick={() => {
                      if(useAgentStore.getState().currentSessionId!==currentSessionId)return;
                      const inspectionEpoch=retireAttachmentInspection();
                      setAttachmentDraft(prev =>
                        prev.owner===currentSessionId&&useAgentStore.getState().currentSessionId===currentSessionId
                          ? {...prev,files:prev.files.filter(selected=>selected!==file),inspectionEpoch}
                          : prev);
                    }}
                    className="flex items-center gap-1.5 rounded-lg border border-border-subtle bg-bg-primary/70 px-2.5 py-1 text-[11px] text-text-tertiary transition-colors hover:text-red-300"
                    title="Remove attachment"
                    type="button"
                  >
                    <Paperclip size={12} />
                    {file.name}
                  </button>
                ))}
                <PlainAttachmentInspection scope={draftScope} selection={attachedFiles}
                  epoch={attachmentDraft.inspectionEpoch} currentEpoch={currentAttachmentInspectionEpoch}/>
              </div>
            )}
            {taskAttachments.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-text-tertiary">
                <span>Files selected for queued or running tasks. Revoking one requires a new submission with fresh files.</span>
                {taskAttachments.map(({ task, file }) => (
                  <button key={`${task.id}/${file.name}`} type="button" className="underline hover:text-red-300"
                    title="Invalidate this task’s original attachment selection; text already sent cannot be recalled"
                    onClick={() => {
                      if(useAgentStore.getState().currentSessionId!==task.sessionId)return;
                      revokeAttachmentFiles(task.sessionId, task.id, file.name);
                      refreshAttachmentAccess(n => n + 1);
                    }}>Revoke {file.name}</button>
                ))}
              </div>
            )}
          </div>

          {attachedFiles.length === 0 && attachmentProblem && (
            <p role="status" className="mb-2 shrink-0 text-xs text-amber-300">{attachmentProblem}</p>
          )}
          {directiveProblem && <p role="status" className="mb-2 shrink-0 text-xs text-amber-300">{directiveProblem}</p>}
          {queueNotice && <p role="status" className="mb-2 shrink-0 text-xs text-amber-300">{queueNotice}</p>}
          <div className="flex min-h-[44px] shrink-0 items-end gap-3">
             <button
               id="tip-drag-files"
               onClick={() => {
                 const input=fileInputRef.current;
                 if(input&&acceptsAttachmentPickerResult(input,fileInputRef.current,currentSessionId,useAgentStore.getState().currentSessionId))input.click();
               }}
               className="p-2.5 text-text-tertiary hover:text-text-secondary transition-colors hover:bg-hover-overlay rounded-xl"
               title="Attach supported UTF-8 text (including Markdown, CSV and JSON) or balanced HTML fragments (4 KiB each). PDF, Word, spreadsheet workbooks and images are not supported." aria-label="Attach text file"
               type="button"
             >
                <Paperclip size={18} />
             </button>
             <textarea
                key={`composer-draft:${draftScope.generation}`}
                id="tip-cmd-k"
                ref={textareaRef}
                value={inputValue}
                onChange={handleInput}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend(e.nativeEvent.isTrusted);
                  }
                }}
                rows={1}
                placeholder="Describe your next objective..."
                className="min-w-0 flex-1 bg-transparent border-none focus:ring-0 text-[15px] py-2.5 placeholder:text-text-tertiary outline-none resize-none min-h-[44px] max-h-[min(200px,22vh)]"
             />
             <div className="flex items-center gap-1">
                <button
                  id="tip-agents"
                  onClick={() => insertComposerText('@planner ')}
                  className="p-2.5 text-text-tertiary hover:text-text-secondary transition-colors hover:bg-hover-overlay rounded-xl font-mono font-bold"
                  title="Mention agent"
                  type="button"
                >
                   @
                </button>
                <VoiceInputButton ref={voiceRef}
                  onTranscription={(text) => {
                    setInputValue(prev => prev + (prev.trim() ? " " : "") + text);
                  }}
                />
                <button
                  onClick={event=>handleSend(event.nativeEvent.isTrusted)}
                  disabled={!objective||!!submissionProblem}
                  title={submissionProblem}
                  aria-label="Send objective"
                  type="button"
                  className={`p-2.5 rounded-xl transition-all ${
                    objective && !submissionProblem
                      ? 'bg-accent-purple text-white shadow-lg shadow-accent-purple/20'
                      : 'text-text-tertiary hover:bg-hover-overlay'
                  }`}
                >
                   <Send size={18} />
                </button>
             </div>
          </div>
        </div>
      </div>

      <AnimatePresence>
        {showBriefPreview && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
            onClick={() => setShowBriefPreview(false)}
          >
            <motion.div
              initial={{ opacity: 0, y: 18, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 18, scale: 0.98 }}
              className="flex max-h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-border-subtle bg-bg-secondary shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
                <div>
                  <div className="text-sm font-semibold text-text-primary">Command Brief Preview</div>
                  <div className="text-xs text-text-tertiary">This is the exact structured payload that will be sent to the agent.</div>
                  {isolateHistory&&<div role="status" className="text-xs text-accent-teal">Earlier chat will not be sent with this task or its retries. Later ordinary tasks may still use this conversation.</div>}
                  {directiveProblem && <div role="status" className="text-xs text-amber-300">{directiveProblem}</div>}
                  {attachmentProblem && <div role="status" className="text-xs text-amber-300">{attachmentProblem}</div>}
                  {queueNotice && <div role="status" className="text-xs text-amber-300">{queueNotice}</div>}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={copyBrief}
                    className="flex items-center gap-1.5 rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-1.5 text-xs font-medium text-text-secondary hover:border-accent-purple/30"
                    type="button"
                  >
                    {copiedBrief ? <Check size={14} className="text-accent-teal" /> : <Copy size={14} />}
                    {copiedBrief ? 'Copied' : briefCopyFailed ? 'Copy failed' : 'Copy'}
                  </button>
                  <button
                    onClick={() => setShowBriefPreview(false)}
                    className="rounded-lg p-2 text-text-tertiary hover:bg-bg-tertiary hover:text-text-primary"
                    type="button"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>
              <pre className="flex-1 overflow-auto whitespace-pre-wrap p-5 font-mono text-xs leading-6 text-text-secondary">
                {currentBrief || 'No objective has been drafted yet.'}
              </pre>
              <div className="flex items-center justify-end gap-2 border-t border-border-subtle px-5 py-4">
                <button
                  onClick={() => setShowBriefPreview(false)}
                  className="rounded-lg border border-border-subtle px-4 py-2 text-sm font-medium text-text-secondary hover:bg-bg-tertiary"
                  type="button"
                >
                  Continue Editing
                </button>
                <button
                  onClick={event=>handleSend(event.nativeEvent.isTrusted)}
                  disabled={!objective||!!submissionProblem}
                  title={submissionProblem}
                  className="flex items-center gap-2 rounded-lg bg-accent-purple px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-accent-purple/20 disabled:cursor-not-allowed disabled:opacity-50"
                  type="button"
                >
                  <Send size={15} />
                  Run Brief
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

const WorkspaceStartPanel: React.FC<{
  onUsePrompt: (prompt: string) => void;
  onShowPromptLibrary?: () => void;
  onShowTemplates?: () => void;
  activeMode: (typeof COMMAND_MODES)[number]['id'];
  onModeChange: (mode: (typeof COMMAND_MODES)[number]['id']) => void;
  enabledContext: string[];
  onToggleContext: (id: string) => void;
  recentObjectives: RecentObjective[];
}> = ({
  onUsePrompt,
  onShowPromptLibrary,
  onShowTemplates,
  activeMode,
  onModeChange,
  enabledContext,
  onToggleContext,
  recentObjectives,
}) => {
  const featuredActions = QUICK_ACTIONS.slice(0, 4);

  return (
    <div className="relative flex-1 overflow-y-auto px-6 py-8">
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(120deg,rgba(124,58,237,0.14),transparent_32%,rgba(13,148,136,0.12)_62%,rgba(245,158,11,0.10))]" />
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[size:48px_48px] opacity-35" />

      <div className="relative mx-auto flex max-w-6xl flex-col gap-6">
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          className="overflow-hidden rounded-lg border border-border-subtle bg-bg-secondary/75 shadow-2xl shadow-black/30 backdrop-blur-xl"
        >
          <div className="grid min-h-[280px] gap-0 lg:grid-cols-[1.25fr_0.75fr]">
            <div className="flex flex-col justify-between gap-8 p-6 md:p-8">
              <div className="flex flex-col gap-5">
                <div className="inline-flex w-fit items-center gap-2 rounded-full border border-border-subtle bg-hover-overlay px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-text-secondary">
                  <Sparkles size={13} className="text-accent-purple" />
                  Manus Command Deck
                </div>
                <div className="max-w-3xl">
                  <h1 className="max-w-3xl text-4xl font-semibold leading-tight text-text-primary">
                    Build, research, debug, and ship from one adaptive workspace.
                  </h1>
                  <p className="mt-3 max-w-2xl text-sm leading-6 text-text-tertiary">
                    Select the mode, choose the context the agent can use, then launch a task from a reusable prompt, template, or custom objective.
                  </p>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                {DECK_METRICS.map((metric) => (
                  <div key={metric.label} className="rounded-lg border border-border-subtle bg-bg-primary/60 p-4">
                    <div className="flex items-center justify-between">
                      <metric.icon size={16} className="text-accent-teal" />
                      <span className="font-mono text-lg text-text-primary">{metric.value}</span>
                    </div>
                    <div className="mt-3 text-[11px] font-semibold uppercase tracking-wider text-text-tertiary">
                      {metric.label}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/*
              Accent tint only — the panel's own surface comes from theme tokens.
              It previously ended on an opaque near-black stop over a `bg-black/20`
              inner card, which left the mode labels grey-on-grey in light mode.
            */}
            <div className="border-t border-border-subtle bg-[linear-gradient(155deg,rgba(124,58,237,0.16),rgba(13,148,136,0.09),transparent)] p-5 lg:border-l lg:border-t-0">
              <div className="flex h-full flex-col justify-between gap-5 rounded-lg border border-border-subtle bg-bg-primary/70 p-4">
                <div>
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-semibold uppercase tracking-wider text-text-tertiary">Launch Profile</div>
                    <Gauge size={16} className="text-amber-300" />
                  </div>
                  <div className="mt-4 grid gap-2">
                    {COMMAND_MODES.map((mode) => (
                      <button
                        key={mode.id}
                        onClick={() => onModeChange(mode.id)}
                        className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left transition-all ${
                          activeMode === mode.id
                            ? 'border-accent-purple/40 bg-accent-purple/10 text-text-primary'
                            : 'border-border-subtle bg-bg-secondary/60 text-text-secondary hover:bg-hover-overlay hover:text-text-primary'
                        }`}
                        type="button"
                      >
                        <span className="flex items-center gap-2 text-sm font-semibold">
                          <mode.icon size={15} />
                          {mode.label}
                        </span>
                        {activeMode === mode.id && <CheckCircle2 size={14} className="text-accent-teal" />}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  onClick={() => onUsePrompt('Create a concise plan, then execute the first high-impact improvement. Verify the result with lint, build, and browser smoke checks.')}
                  className="flex items-center justify-between rounded-lg bg-text-primary px-4 py-3 text-sm font-semibold text-bg-primary transition-transform hover:translate-y-[-1px]"
                  type="button"
                >
                  Prime a Launch Brief
                  <ArrowRight size={16} />
                </button>
              </div>
            </div>
          </div>
        </motion.div>

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {featuredActions.map((action) => (
            <motion.button
              key={action.label}
              onClick={() => onUsePrompt(action.prompt)}
              whileHover={{ y: -3 }}
              className="group flex min-h-40 flex-col items-start justify-between rounded-lg border border-border-subtle bg-bg-secondary/80 p-4 text-left shadow-lg shadow-black/20 transition-colors hover:border-accent-purple/30 hover:bg-bg-tertiary/80"
              type="button"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-border-subtle bg-[linear-gradient(135deg,rgba(255,255,255,0.08),rgba(255,255,255,0.02))]">
                <action.icon size={18} className={action.color} />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-text-primary group-hover:text-accent-purple">
                  {action.label}
                </h3>
                <p className="mt-1 line-clamp-3 text-xs leading-5 text-text-tertiary">
                  {action.prompt}
                </p>
              </div>
            </motion.button>
          ))}
        </div>

        <div className="rounded-lg border border-border-subtle bg-bg-secondary/70 p-4 backdrop-blur-xl">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-text-primary">Context Channels</div>
              <div id="dashboard-context-hint" className="text-xs text-text-tertiary">Context guides the brief without granting tools. Keep at least one selected.</div>
            </div>
            <Workflow size={18} className="text-accent-teal" />
          </div>
          <div role="group" aria-label="Dashboard context guidance" aria-describedby="dashboard-context-hint"
            className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
            {CONTEXT_OPTIONS.map((option) => {
              const isEnabled = enabledContext.includes(option.id);
              const isLocked = isEnabled && enabledContext.length === 1;
              return (
                <button
                  key={option.id}
                  onClick={() => onToggleContext(option.id)}
                  aria-label={option.label}
                  aria-describedby={`dashboard-context-${option.id}-instruction`}
                  aria-pressed={isEnabled}
                  disabled={isLocked}
                  title={isLocked ? 'Choose another context before turning this one off.' : undefined}
                  className={`flex min-h-24 flex-col justify-between rounded-lg border p-3 text-left transition-colors disabled:cursor-not-allowed ${
                    isEnabled
                      ? 'border-accent-teal/40 bg-accent-teal/10 text-text-primary'
                      : 'border-border-subtle bg-bg-primary/50 text-text-tertiary hover:border-accent-purple/30 hover:text-text-secondary'
                  }`}
                  type="button"
                >
                  <div className="flex items-center justify-between">
                    <option.icon size={16} className={isEnabled ? 'text-accent-teal' : undefined} />
                    {isEnabled && <CheckCircle2 size={14} className="text-accent-teal" />}
                  </div>
                  <div>
                    <div className="text-xs font-semibold">{option.label}</div>
                    <div id={`dashboard-context-${option.id}-instruction`} className="mt-1 line-clamp-2 text-[11px] leading-4 opacity-70">{option.instruction}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {recentObjectives.length > 0 && (
          <div className="rounded-lg border border-border-subtle bg-bg-secondary/70 p-4 backdrop-blur-xl">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-text-primary">Recent Objectives</div>
                <div className="text-xs text-text-tertiary">Restart a previous brief without leaving the workspace.</div>
              </div>
              <History size={18} className="text-amber-300" />
            </div>
            <div className="grid gap-2 md:grid-cols-2">
              {recentObjectives.map((objective) => (
                <button
                  key={objective.id}
                  onClick={() => onUsePrompt(objective.text)}
                  className="group rounded-lg border border-border-subtle bg-bg-primary/50 p-3 text-left transition-colors hover:border-accent-purple/30 hover:bg-bg-tertiary/70"
                  type="button"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-accent-teal">
                      {objective.mode}
                    </span>
                    <span className="text-[10px] text-text-tertiary">
                      {new Date(objective.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <p className="mt-2 line-clamp-2 text-xs leading-5 text-text-secondary group-hover:text-text-primary">
                    {objective.text}
                  </p>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          <button
            onClick={onShowPromptLibrary}
            className="flex items-center justify-between rounded-lg border border-border-subtle bg-bg-secondary/70 px-4 py-3 text-left transition-colors hover:border-accent-purple/30 hover:bg-bg-tertiary/80 disabled:cursor-not-allowed disabled:opacity-50"
            type="button"
            disabled={!onShowPromptLibrary}
          >
            <div className="flex items-center gap-3">
              <BookOpen size={18} className="text-accent-purple" />
              <div>
                <div className="text-sm font-semibold text-text-primary">Prompt Library</div>
                <div className="text-xs text-text-tertiary">Saved prompts, favorites, tags, and reusable task starters.</div>
              </div>
            </div>
          </button>
          <button
            onClick={onShowTemplates}
            className="flex items-center justify-between rounded-lg border border-border-subtle bg-bg-secondary/70 px-4 py-3 text-left transition-colors hover:border-accent-purple/30 hover:bg-bg-tertiary/80 disabled:cursor-not-allowed disabled:opacity-50"
            type="button"
            disabled={!onShowTemplates}
          >
            <div className="flex items-center gap-3">
              <LayoutTemplate size={18} className="text-accent-teal" />
              <div>
                <div className="text-sm font-semibold text-text-primary">Session Templates</div>
                <div className="text-xs text-text-tertiary">Create a categorized session with a prepared first objective.</div>
              </div>
            </div>
          </button>
        </div>
      </div>
    </div>
  );
};
