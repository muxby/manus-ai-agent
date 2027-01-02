import { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref, type MouseEvent } from 'react';
import { Mic, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import {loadTiny, recognizeTiny, type TinyLanguage} from '../../agent-core/voice/tinyAsr';
import { voicePanelPlacement, type VoicePanelPlacement } from './voicePanelPlacement';
import { MAX_SECONDS, VOICE_ORIGIN, VoiceRecorder, checkSpeechService, transcribeLocally, voiceCaptureAvailability, SpeechServiceError, voiceRecordingProblem } from '../../agent-core/voice/stt';

import { useAgentStore } from '../../store/useAgentStore';
import { composerDrafts, uniqueDraftOwner, type ComposerDraftScope } from '../../lib/composerDrafts';
import { prepareSelectedVoiceWav, selectedVoiceWavMetadata, selectedVoiceWavProblem } from '../../agent-core/voice/canonicalVoiceWav';
import { VoiceRequestOwner } from '../../agent-core/voice/requestOwner';
import { FREEAPI_TRANSCRIPTION_URL, FREEAPI_TIMEOUT_MS, FreeApiReviewConsent, FreeApiTranscriptionError, transcribeWithFreeApi } from '../../agent-core/voice/freeApiTranscription';
import { VoicePlayback, type VoicePlaybackStatus } from '../../agent-core/voice/playback';
import { isVoiceDictationShortcut, VOICE_DICTATION_SHORTCUT_LABEL } from '../../lib/appShortcuts';

type State = 'setup' | 'checking' | 'ready' | 'starting' | 'recording' | 'review' | 'transcribing' |
  'tiny-loading' | 'tiny-working' | 'choosing-wav' | 'reading-wav' | 'wav-checking' | 'freeapi-consent' | 'freeapi-transcribing';
type RequestKind = 'check' | 'wav-check' | 'transcribe' | 'freeapi';
type VoiceOwner=Readonly<{sessionId:string|null;view:string;scope:ComposerDraftScope}>;
type WavPicker=Readonly<{owner:VoiceOwner;generation:number;input:HTMLInputElement;dispose:()=>void}>;
type WavRead=Readonly<{owner:VoiceOwner;generation:number;file:File;host:HTMLElement;controller:AbortController}>;
// The owning composer may retire its own dictation on explicit consumption.
// This handle cannot start a microphone, check a service or send speech.
export interface VoiceInputHandle { readonly discard: () => void }
export function VoiceInputButton({ onTranscription, ref }: { onTranscription: (text: string) => void; ref?:Ref<VoiceInputHandle> }) {
  const [open, setOpen] = useState(false), [state, set] = useState<State>('setup'), [error, setError] = useState('');
  const [freeApiReceipt,setFreeApiReceipt] = useState<number|null>(null);
  const [availability,setAvailability] = useState(voiceCaptureAvailability);
  const [playbackStatus,setPlaybackStatus] = useState<VoicePlaybackStatus>('idle'), [playbackIssue,setPlaybackIssue] = useState('');
  const playback = useRef(new VoicePlayback());
  const owner = useRef<VoiceOwner | null>(null);
  const wavChooseButton=useRef<HTMLButtonElement>(null);
  const wavPicker=useRef<WavPicker|null>(null),consumingWavPicker=useRef<WavPicker|null>(null);
  // Keep one unsettled native File read occupied even after cancellation.
  // A retired read can never publish, and repeated new selections cannot
  // stack local media buffers while the old read is still settling.
  const wavRead=useRef<WavRead|null>(null),importedClip=useRef<Blob|null>(null);
  const [wavReadBusy,setWavReadBusy]=useState(false);
  const mounted=useRef(false);
  const requests = useRef(new VoiceRequestOwner());
  const freeApiConsent = useRef(new FreeApiReviewConsent());
  const localReady = useRef(false);
  const tinyWorker=useRef<Worker|null>(null);
  const [tinyLang,setTinyLang]=useState<TinyLanguage>('en'), [tinyReady,setTinyReady]=useState(false);
  const retireTiny=useCallback(()=>{tinyWorker.current?.terminate();tinyWorker.current=null;},[]);
  const recorder = useRef<VoiceRecorder | null>(null), audio = useRef<Blob | null>(null);
  const trigger = useRef<HTMLButtonElement>(null), group = useRef<HTMLDivElement>(null);
  const panel=useRef<HTMLElement>(null), instructionBody=useRef<HTMLDivElement>(null), panelId=useId(), freeApiConsentId=useId();
  const focusedPanel=useRef(false), consentMessage=useRef<HTMLParagraphElement>(null);
  const [placement,setPlacement]=useState<VoicePanelPlacement|null>(null);
  const retireWav=useCallback(()=>{
    const pending=wavPicker.current,consuming=consumingWavPicker.current,reading=wavRead.current;
    wavPicker.current=null;consumingWavPicker.current=null;importedClip.current=null;
    // Revoke first: disposing a live chooser is not a grant for an older
    // event or still-unsettled File read to publish.
    try{reading?.controller.abort();}
    finally{try{pending?.dispose();}finally{if(consuming!==pending)consuming?.dispose();}}
  },[]);
  const discard = useCallback(() => {
    owner.current=null;retireTiny();
    freeApiConsent.current.clear(); localReady.current=false;
    requests.current.invalidate();
    try{retireWav();}
    finally{
      playback.current.stop();
      recorder.current?.cancel(); recorder.current=null;audio.current=null;
    }
  }, [retireTiny,retireWav]);
  const stopPlayback=useCallback(()=>{
    playback.current.stop();
    setPlaybackStatus('idle');setPlaybackIssue('');
  },[]);
  const close = useCallback(() => { discard();setFreeApiReceipt(null); setOpen(false); setPlacement(null); set('setup'); setError('');
    setPlaybackStatus('idle');setPlaybackIssue(''); }, [discard]);
  useImperativeHandle(ref,()=>Object.freeze({discard:close}),[close]);
  const stillCurrent = useCallback((seq:number=requests.current.generation)=>{
    const selected=owner.current, current=useAgentStore.getState();
    try{
      if(seq!==requests.current.generation||!selected||document.hidden||
        selected.sessionId!==current.currentSessionId||selected.view!==current.view||current.view!=='workspace'||
        uniqueDraftOwner(current.currentSessionId,current.sessions)!==selected.sessionId||!composerDrafts.isCurrent(selected.scope))return false;
      return owner.current===selected&&requests.current.generation===seq&&useAgentStore.getState()===current&&
        !document.hidden&&composerDrafts.isCurrent(selected.scope);
    }catch{return false;}
  },[]);
  const openPanel = useCallback(()=>{
    const current=useAgentStore.getState();
    if (current.view!=='workspace') return;
    if (!stillCurrent()) {
      discard();
      const scope=composerDrafts.getScope();
      if(document.hidden||uniqueDraftOwner(current.currentSessionId,current.sessions)!==current.currentSessionId||
        scope.owner!==current.currentSessionId||!composerDrafts.isCurrent(scope)||useAgentStore.getState()!==current)return;
      owner.current=Object.freeze({sessionId:current.currentSessionId,view:current.view,scope});
      setTinyReady(false);setAvailability(voiceCaptureAvailability());
      set('setup');setError('');setPlaybackStatus('idle');setPlaybackIssue('');
    }
    setOpen(true);
  },[discard,stillCurrent]);
  const finish = useCallback(() => {
    const active = recorder.current;
    if (!active || !stillCurrent()) return;
    recorder.current = null;
    try { importedClip.current=null;audio.current = active.stop(); set('review'); }
    catch (e) { set(localReady.current?'ready':'setup'); setError(voiceRecordingProblem(e)); }
  }, [stillCurrent]);

  useLayoutEffect(() => {
    mounted.current=true;
    // Cancel synchronously on the store transition, before React commits a
    // different session view. A late service or permission response cannot
    // enter the new composer even if the old DOM is still mounted.
    const off=useAgentStore.subscribe((next,previous)=>{
      if (next.currentSessionId!==previous.currentSessionId || next.view!==previous.view||
          uniqueDraftOwner(next.currentSessionId,next.sessions)!==uniqueDraftOwner(previous.currentSessionId,previous.sessions)) close();
    });
    const drafts=composerDrafts.subscribe(()=>{if(owner.current&&!composerDrafts.isCurrent(owner.current.scope))close();});
    return ()=>{mounted.current=false;off();drafts();discard();};
  },[close,discard]);
  useLayoutEffect(()=>{
    if(!open)return;
    const update=()=>{
      const anchor=trigger.current;
      if(!anchor?.isConnected)return;
      const next=voicePanelPlacement(anchor.getBoundingClientRect(),window.innerWidth,window.innerHeight);
      setPlacement(previous=>previous&&previous.left===next.left&&previous.width===next.width&&
        previous.maxHeight===next.maxHeight&&previous.top===next.top&&previous.bottom===next.bottom?previous:next);
    };
    update();
    // The body portal escapes the intentionally clipped composer. Keep it
    // bounded and anchored when the desktop window or composer resizes.
    window.addEventListener('resize',update);
    document.addEventListener('scroll',update,true);
    const observer=typeof ResizeObserver==='function'?new ResizeObserver(update):undefined;
    if(trigger.current)observer?.observe(trigger.current);
    if(group.current?.parentElement)observer?.observe(group.current.parentElement);
    return ()=>{window.removeEventListener('resize',update);document.removeEventListener('scroll',update,true);observer?.disconnect();};
  },[open]);
  useLayoutEffect(()=>{
    if(!open){focusedPanel.current=false;return;}
    if(panel.current&&!focusedPanel.current){focusedPanel.current=true;panel.current.focus({preventScroll:true});}
  },[open,placement]);
  useLayoutEffect(()=>{
    // A new status/result must not be hidden under expanded installation help.
    // Only the internal panel scrolls, never the workspace or task composer.
    // Disable its automatic scroll anchoring below: a relayout can otherwise
    // shift the new status after this explicit reset, clipping its first line.
    if(open&&instructionBody.current)instructionBody.current.scrollTop=0;
    if(open&&state==='freeapi-consent')consentMessage.current?.focus({preventScroll:true});
  },[open,state,error]);

  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { close(); trigger.current?.focus(); } };
    const hidden = () => { if (document.hidden) close(); };
    const outside = (e: PointerEvent) => {
      if (!group.current?.contains(e.target as Node) && !panel.current?.contains(e.target as Node)) close();
    };
    document.addEventListener('keydown', key); document.addEventListener('visibilitychange', hidden);
    document.addEventListener('pointerdown', outside, true);window.addEventListener('pagehide',close);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('visibilitychange', hidden);
      document.removeEventListener('pointerdown', outside, true);window.removeEventListener('pagehide',close); };
  }, [open, close]);
  useEffect(() => {
    if (state !== 'recording') return;
    const timeout = window.setTimeout(finish, MAX_SECONDS * 1000);
    return () => window.clearTimeout(timeout);
  }, [state, finish]);
  useEffect(() => {
    const hotkey = (e: KeyboardEvent) => {
      if (isVoiceDictationShortcut(e) && useAgentStore.getState().view === 'workspace' &&
          !document.querySelector('[aria-modal="true"]')) {
        e.preventDefault(); openPanel(); (panel.current??trigger.current)?.focus({preventScroll:true}); // Opens controls only; never turns on a microphone.
      }
    };
    window.addEventListener('keydown', hotkey); return () => window.removeEventListener('keydown', hotkey);
  }, [openPanel]);

  async function run(kind: RequestKind, receipt?:number|null) {
    const clip=audio.current;
    if (!stillCurrent() || requests.current.pending || recorder.current || wavPicker.current || (wavRead.current&&!wavRead.current.controller.signal.aborted) ||
        (kind === 'check' ? !!clip : !clip)) return;
    if (kind==='check') {
      if(state!=='setup'&&state!=='ready')return;
      const supported=voiceCaptureAvailability();setAvailability(supported);
      if (!supported.available) return;
      localReady.current=false;
    } else if(kind==='wav-check'){
      if(state!=='review'||importedClip.current!==clip||localReady.current)return;
    } else if(kind==='transcribe') {
      if(state!=='review'||!localReady.current)return;
    } else {
      // This handler is reachable only from a second affirmative gesture.
      // Consume the offer synchronously, before encoding or starting a POST.
      if(state!=='freeapi-consent'||document.hidden||
          !freeApiConsent.current.take(receipt,clip!,requests.current.generation))return;
      setFreeApiReceipt(null);
    }
    const ticket = requests.current.begin();
    if (!ticket) return;
    const { generation: seq, controller: ctrl } = ticket;
    if (kind !== 'check') stopPlayback();
    const ownsRequest = () => stillCurrent(seq) && requests.current.owns(ticket);
    const ownsClip=()=>ownsRequest()&&audio.current===clip&&!document.hidden;
    const health=kind==='check'||kind==='wav-check';
    const current=()=>kind==='check'?ownsRequest():ownsClip();
    const timeout = window.setTimeout(() => ctrl.abort(), health ? 5000 : kind==='freeapi'?FREEAPI_TIMEOUT_MS:90000);
    setError('');set(kind==='check'?'checking':kind==='wav-check'?'wav-checking':kind==='freeapi'?'freeapi-transcribing':'transcribing');
    try {
      if(!current())return;
      if (health) {
        await checkSpeechService(ctrl.signal);
        ctrl.signal.throwIfAborted();
        if (current()) { localReady.current=true;set(kind==='check'?'ready':'review'); }
      } else {
        const text = kind==='freeapi'
          ? await transcribeWithFreeApi(clip!,ctrl.signal,ownsClip)
          : await transcribeLocally(clip!,ctrl.signal);
        ctrl.signal.throwIfAborted();
        if (current()) { onTranscription(text); close(); trigger.current?.focus(); }
      }
    } catch (e) {
      if (current()) {
        const reason = (e instanceof SpeechServiceError || e instanceof FreeApiTranscriptionError) && !ctrl.signal.aborted
          ? e.message : 'Connection failed or timed out.';
        setError(health
          ? (e instanceof SpeechServiceError && e.code==='loading' ? reason : 'Local Whisper unavailable. ' + reason)
          : kind === 'freeapi'
            ? 'FreeAPI transcription did not finish. Your draft is unchanged. '+reason+' FreeAPI may have received the request. Any retry needs separate consent.'
            : 'Transcription did not finish. Your draft is unchanged. '+reason);
        set(kind === 'check' ? 'setup' : 'review');
      }
    } finally { window.clearTimeout(timeout); requests.current.finish(ticket); }
  }

  async function tinyAction(action:'load'|'recognize') {
    const clip=audio.current;
    if(!stillCurrent()||requests.current.pending||recorder.current||wavPicker.current||wavRead.current||
       (state!=='setup'&&state!=='ready'&&state!=='review')||
       (action==='recognize'&&(!clip||state!=='review'||!tinyWorker.current)))return;
    const ticket=requests.current.begin();if(!ticket)return;
    const {controller,generation}=ticket;
    const valid=()=>requests.current.owns(ticket)&&stillCurrent(generation)&&audio.current===clip;
    const restore=()=>set(clip?'review':localReady.current?'ready':'setup');
    stopPlayback();setError('');set(action==='load'?'tiny-loading':'tiny-working');
    const timeout=window.setTimeout(()=>controller.abort(),120000);
    try{
      if(action==='load'){
        retireTiny();setTinyReady(false);
        const worker=await loadTiny(tinyLang,controller.signal);
        if(!valid()||controller.signal.aborted){worker.terminate();return;}
        tinyWorker.current=worker;setTinyReady(true);restore();
      }else{
        const result=await recognizeTiny(tinyWorker.current!,clip!,controller.signal);
        if(valid()&&!controller.signal.aborted){onTranscription(result);close();trigger.current?.focus();}
      }
    }catch{
      if(valid()){
        retireTiny();setTinyReady(false);restore();
        setError(action==='load'?'TinyASR could not load the verified language pack or WebAssembly engine. Check your connection for the first download. No audio was sent.':
          'TinyASR did not return usable speech. Your draft is unchanged; reload the model to retry.');
      }
    }finally{window.clearTimeout(timeout);requests.current.finish(ticket);}
  }
  function cancelTiny(){
    requests.current.invalidate();retireTiny();setTinyReady(false);
    set(audio.current?'review':localReady.current?'ready':'setup');setError('TinyASR cancelled. Your draft is unchanged.');
  }

  function offerFreeApiConsent() {
    const clip=audio.current;
    if(state!=='review'||!clip||!stillCurrent()||document.hidden||requests.current.pending||recorder.current||wavPicker.current||(wavRead.current&&!wavRead.current.controller.signal.aborted))return;
    stopPlayback();setError('');
    setFreeApiReceipt(freeApiConsent.current.offer(clip,requests.current.generation));
    set('freeapi-consent');
  }
  function cancelFreeApiConsent(receipt:number|null) {
    const clip=audio.current;
    if(state!=='freeapi-consent'||!clip||!stillCurrent()||requests.current.pending||
        !freeApiConsent.current.take(receipt,clip,requests.current.generation))return;
    setFreeApiReceipt(null);set('review');setError('FreeAPI transfer not approved. No new FreeAPI request was made.');
  }

  async function record(cloudReview=false) {
    if (!stillCurrent() || requests.current.pending || recorder.current || audio.current || wavPicker.current || (wavRead.current&&!wavRead.current.controller.signal.aborted) ||
        (cloudReview?state!=='setup':state!=='ready'||!localReady.current)) return;
    const supported=voiceCaptureAvailability(); setAvailability(supported);
    if (!supported.available) return;
    importedClip.current=null;
    const seq = requests.current.generation, rec = new VoiceRecorder(); recorder.current = rec;
    freeApiConsent.current.clear();setFreeApiReceipt(null);setError(''); set('starting');
    const failed = (e: unknown) => {
      if (!stillCurrent(seq) || recorder.current !== rec) return;
      recorder.current = null;
      audio.current = null;
      rec.cancel();
      set(localReady.current?'ready':'setup'); setError(voiceRecordingProblem(e));
    };
    try {
      await rec.start(finish, failed);
      if (stillCurrent(seq) && recorder.current === rec) set('recording');
    } catch (e) { failed(e); }
  }
  function cancelRequest(kind: RequestKind) {
    if (!stillCurrent() || !requests.current.pending) return;
    freeApiConsent.current.clear();setFreeApiReceipt(null);
    requests.current.invalidate();
    set(kind === 'check' ? 'setup' : 'review');
    setError(kind === 'check' ? 'Model check cancelled. No microphone was accessed.' :
      kind==='wav-check'?'Model check cancelled. No audio or microphone was accessed.':
      kind==='freeapi'
        ? 'FreeAPI transcription cancelled in Manus. The external service may finish a request it already received. Your draft is unchanged; a retry requires new consent.'
        : 'Transcription cancelled in Manus. The local service may finish a request it already received. Your draft is unchanged; retry or discard the recording.');
  }
  function discardCapture() {
    if (!stillCurrent()) return;
    stopPlayback();
    freeApiConsent.current.clear();setFreeApiReceipt(null);
    requests.current.invalidate();
    const active = recorder.current;
    recorder.current = null;
    audio.current = null;importedClip.current=null;
    active?.cancel();
    set(localReady.current?'ready':'setup');
    setError(state === 'starting' ?
      'Microphone request cancelled. Dismiss any open system prompt; a late granted track will be stopped.' :
      'Recording discarded. Your draft is unchanged.');
  }
  const cancelWavSelection=()=>{
    if(!stillCurrent()||(state!=='choosing-wav'&&state!=='reading-wav')||audio.current)return;
    retireWav();set(localReady.current?'ready':'setup');
    setError('Local WAV selection cancelled. Your draft is unchanged.');
  };
  async function readWav(lease:WavRead){
    const exact=()=>mounted.current&&wavRead.current===lease&&owner.current===lease.owner&&
      !lease.controller.signal.aborted&&panel.current===lease.host&&!audio.current&&!recorder.current&&!requests.current.pending;
    const current=()=>exact()&&lease.host.isConnected&&stillCurrent(lease.generation)&&exact();
    try{
      if(!current())return;
      const clip=await prepareSelectedVoiceWav(lease.file,lease.controller.signal,current);
      if(!current())return;
      // The exact validated name-free clip, not the File, is now eligible
      // for playback and separately reviewed transfer. Health was not checked.
      audio.current=clip;importedClip.current=clip;localReady.current=false;set('review');
    }catch(error){
      if(current()){
        set(localReady.current?'ready':'setup');
        setError(error instanceof Error&&error.message===selectedVoiceWavProblem?error.message:'Could not read the selected local WAV. Your draft is unchanged.');
      }
    }finally{
      if(wavRead.current===lease){wavRead.current=null;if(mounted.current)setWavReadBusy(false);}
    }
  }
  function chooseWav(event:MouseEvent<HTMLButtonElement>){
    const selected=owner.current,host=panel.current,button=event.currentTarget,generation=requests.current.generation;
    if(!event.nativeEvent.isTrusted||!selected||!host||button!==wavChooseButton.current||!button.isConnected||!host.contains(button)||
      !stillCurrent(generation)||wavPicker.current||consumingWavPicker.current||wavRead.current||requests.current.pending||recorder.current||audio.current||
      (state!=='setup'&&state!=='ready'))return;
    const input=document.createElement('input');input.type='file';input.accept='.wav,audio/wav,audio/x-wav';input.multiple=false;
    input.hidden=true;input.setAttribute('aria-label','Select one canonical local WAV');
    let picker:WavPicker;
    const exact=()=>wavPicker.current===picker&&owner.current===selected&&host===panel.current;
    const live=()=>exact()&&host.isConnected&&input.isConnected&&host.contains(input)&&stillCurrent(generation)&&exact();
    const dispose=()=>{
      input.removeEventListener('change',change);input.removeEventListener('cancel',cancel);
      try{input.value='';}catch{/* retired */}
      try{input.remove();}catch{/* retired */}
    };
    function cancel(cancelled:Event){
      if(!cancelled.isTrusted||cancelled.target!==input||cancelled.currentTarget!==input||!live())return;
      wavPicker.current=null;dispose();if(owner.current===selected&&stillCurrent(generation)){
        set(localReady.current?'ready':'setup');setError('Local WAV selection cancelled. Your draft is unchanged.');
      }
    }
    function change(changed:Event){
      if(!changed.isTrusted||changed.target!==input||changed.currentTarget!==input||!live())return;
      let file:File|undefined;
      try{const files=input.files;if(files?.length===1)file=files.item(0)??undefined;}catch{/* invalid */}
      if(!live())return;
      // Consume the one trusted chooser before reading; old input events
      // cannot target another review even if the session name returns.
      wavPicker.current=null;consumingWavPicker.current=picker;
      dispose();
      const consumed=consumingWavPicker.current===picker;
      if(consumed)consumingWavPicker.current=null;
      const selectionCurrent=()=>owner.current===selected&&panel.current===host&&!wavPicker.current&&!consumingWavPicker.current&&!wavRead.current&&
        !requests.current.pending&&!recorder.current&&!audio.current&&host.isConnected&&stillCurrent(generation)&&
        owner.current===selected&&panel.current===host&&!wavPicker.current&&!consumingWavPicker.current&&!wavRead.current;
      if(!consumed||!selectionCurrent())return;
      if(!selectedVoiceWavMetadata(file)){
        if(selectionCurrent()){set(localReady.current?'ready':'setup');setError(selectedVoiceWavProblem);}
        return;
      }
      // A file metadata accessor can retire the chooser or open another
      // review. It must not publish an old receipt into that review.
      if(!selectionCurrent())return;
      const lease=Object.freeze({owner:selected,generation,file,host,controller:new AbortController()});
      wavRead.current=lease;setWavReadBusy(true);set('reading-wav');setError('');
      void readWav(lease);
    }
    picker=Object.freeze({owner:selected,generation,input,dispose});
    wavPicker.current=picker;input.addEventListener('change',change);input.addEventListener('cancel',cancel);
    try{
      host.appendChild(input);if(!live())throw Error();
      set('choosing-wav');setError('');input.click();
    }catch{
      if(wavPicker.current===picker)wavPicker.current=null;dispose();
      if(owner.current===selected&&stillCurrent(generation)){set(localReady.current?'ready':'setup');setError('Could not open the local WAV chooser. Your draft is unchanged.');}
    }
  }
  function playRecording() {
    const clip=audio.current, seq=requests.current.generation;
    if(state!=='review' || !clip || !stillCurrent(seq) || requests.current.pending || recorder.current
      || playbackStatus!=='idle')return;
    const current=()=>stillCurrent(seq)&&audio.current===clip&&!requests.current.pending;
    setPlaybackIssue('');
    playback.current.play(clip,current,(status,issue)=>{
      if(current()){setPlaybackStatus(status);setPlaybackIssue(issue??'');}
    });
  }
  const reviewClip=audio.current;
  const imported=!!reviewClip&&reviewClip===importedClip.current;
  const importedGesture=(event:MouseEvent<HTMLButtonElement>)=>{
    const button=event.currentTarget,host=panel.current;
    return !!reviewClip&&importedClip.current===reviewClip&&audio.current===reviewClip&&
      event.nativeEvent.isTrusted&&!!host?.isConnected&&button.isConnected&&host.contains(button)&&
      stillCurrent()&&panel.current===host&&importedClip.current===reviewClip&&audio.current===reviewClip;
  };
  const secondary = 'rounded-lg border border-border-subtle px-3 py-1.5 text-sm font-medium text-text-secondary hover:bg-hover-overlay disabled:opacity-60';
  const button = 'rounded-lg bg-accent-purple/15 px-3 py-1.5 text-sm font-medium text-accent-purple disabled:opacity-60';
  return <div className="relative flex items-center" ref={group}>
    <button type="button" ref={trigger} aria-label="Voice dictation" title={`Voice dictation (${VOICE_DICTATION_SHORTCUT_LABEL})`} aria-expanded={open} aria-controls={open?panelId:undefined}
      className="p-2.5 rounded-xl text-text-tertiary hover:text-text-secondary hover:bg-hover-overlay" onClick={() => open ? close() : openPanel()}><Mic size={18}/></button>
    {open && placement && createPortal(<section id={panelId} ref={panel} tabIndex={-1} aria-label={state==='freeapi-consent'||state==='freeapi-transcribing'?'FreeAPI cloud voice dictation':'Local voice dictation'} style={placement}
      className="fixed z-50 flex flex-col overflow-hidden rounded-xl border border-border-subtle bg-bg-secondary p-4 text-sm text-text-primary shadow-xl">
      <div className="flex shrink-0 items-center justify-between gap-2"><strong>Voice dictation · local first</strong><button type="button" aria-label="Close and discard recording" onClick={() => {close(); trigger.current?.focus();}}><X size={16}/></button></div>
      <div ref={instructionBody} tabIndex={0} role="group" aria-label="Voice instructions and status" style={{overflowAnchor:'none'}} className="my-2 min-h-0 overflow-y-auto overscroll-contain pr-1 text-xs text-text-secondary focus:outline-accent-purple/40">
        {/* Keep the short pending-check status visible while the reader
            scrolls the expanded manual help. Other (including reviewed
            recording and cloud-consent) states keep their usual scroll. */}
        <div role="status" className={state==='checking'?'sticky top-0 z-10 bg-bg-secondary':undefined}>
          {state === 'setup' && <>TinyASR recognizes speech on this device, not your Ollama/Qwen chat model. No API key is needed. Local Whisper is optional; Manus does not install or download it. {error?'No current ready result; check again after resolving the issue.':<>The service at <code>{VOICE_ORIGIN}</code> has not been checked.</>} TinyASR needs no speech server. You may also record up to {MAX_SECONDS} seconds privately for an optional FreeAPI cloud transcription, with a separate confirmation after recording.</>}
          {state === 'checking' && <>Checking the fixed local speech service at <code>{VOICE_ORIGIN}</code>. This does not open your microphone, download a model, or run transcription.</>}
          {state === 'ready' && <>Last local speech service check reported the model ready. No transcription has been tested. This check does not verify your microphone or the service's model identity. Record up to {MAX_SECONDS} seconds using the default microphone. You choose whether to transcribe.</>}
          {state==='tiny-loading'&&'Preparing the verified TinyASR model. The first load downloads weights, never your recording.'}
          {state==='tiny-working'&&'Transcribing on this device with TinyASR…'}
          {state === 'starting' && 'Waiting for microphone access…'}
          {state === 'recording' && 'Recording. Stop when you finish, or close to discard.'}
          {state === 'choosing-wav' && 'Choose a single local canonical WAV. No microphone or service is being accessed.'}
          {state === 'reading-wav' && 'Checking the exact bounded local WAV bytes. No microphone or service is being accessed.'}
          {state === 'wav-checking' && <>Checking the fixed local speech service at <code>{VOICE_ORIGIN}</code> for this selected clip. No audio or microphone is accessed by this check.</>}
          {state === 'review' && <>{imported&&<span className="block font-semibold">Selected local WAV · exact PCM, no filename or audio sent by selection.</span>}{localReady.current
            ? <>Mic off. Transcribe sends this recording only to {VOICE_ORIGIN} and adds the result to your draft. It will not send a task. Manus cannot verify how the separate service handles the recording.</>
            : <>Mic off. Your clip remains in Manus memory. Load TinyASR or choose its on-device transcription. Local Whisper has not reported ready. {imported?'Check the local speech model for this WAV, or separately review the optional FreeAPI transfer.':'You can choose to review the optional FreeAPI transfer or discard the clip and check local Whisper.'}</>} You can play it locally first without sending audio. {playbackStatus==='starting'?'Starting local playback…':playbackStatus==='playing'?'Playing local recording…':''}</>}
          {state === 'transcribing' && 'Mic off. Waiting for the local speech service…'}
          {state === 'freeapi-consent' && <p id={freeApiConsentId} ref={consentMessage} tabIndex={-1} className="space-y-1 text-text-primary">
            <strong className="block text-amber-400">External cloud transcription: your recording will leave this device.</strong>
            Send this exact recording once to <code className="break-all">{FREEAPI_TRANSCRIPTION_URL}</code>. FreeAPI describes forwarding audio to a cloud speech engine; Manus cannot independently verify retention or downstream handling. The service receives normal connection metadata. Only this reviewed clip is sent, not chat history or your draft. The returned words will be added to your editable draft, never submitted automatically. Cancelling after transfer cannot recall audio already sent.
          </p>}
          {state === 'freeapi-transcribing' && <>Mic off. Waiting for FreeAPI cloud transcription at <code className="break-all">{FREEAPI_TRANSCRIPTION_URL}</code>. The audio may already have left your device; cancellation cannot recall it.</>}
        </div>
        {availability.available===false && <p role="alert" className="mb-2 text-xs text-amber-400">{availability.reason} This check does not access your microphone.</p>}
        {error && <p role="alert" className="mb-2 text-xs text-amber-400">{error}</p>}
        {state==='review'&&playbackIssue&&<p role="alert" className="mb-2 text-xs text-amber-400">{playbackIssue}</p>}
        {wavReadBusy&&(state==='setup'||state==='ready')&&<p className="mb-2 text-xs text-text-tertiary">A cancelled file read is still settling; wait before choosing another WAV.</p>}
        {(state==='setup'||state==='ready'||state==='review')&&<fieldset className="my-2 rounded-lg border border-border-subtle p-2">
          <legend className="px-1 font-semibold text-text-primary">Telegram TinyASR · on device</legend>
          <label>Speech language <select value={tinyLang} className="bg-bg-secondary text-text-primary" aria-label="TinyASR speech language" onChange={event=>{
            retireTiny();setTinyReady(false);setError('');setTinyLang(event.target.value==='ur'?'ur':'en');
          }}><option value="en">English</option><option value="ur">Urdu</option></select></label>
          <p className="my-1">{tinyReady?'Model ready. No audio leaves Manus.':'First load downloads only language weights from GitHub. Later loads use the verified browser cache when available.'}</p>
          {!tinyReady&&<button type="button" className={button} onClick={e=>{if(e.nativeEvent.isTrusted)void tinyAction('load');}}>Load TinyASR · {tinyLang==='en'?'31.9':'30.4'} MiB</button>}
          {tinyReady&&(state==='setup'||state==='ready')&&<button type="button" className={button} disabled={!availability.available} onClick={e=>{if(e.nativeEvent.isTrusted)void record(state==='setup');}}>Record with TinyASR</button>}
          {tinyReady&&state==='review'&&<button type="button" className={button} onClick={e=>{if(e.nativeEvent.isTrusted&&(!importedClip.current||importedGesture(e)))void tinyAction('recognize');}}>Transcribe on device to draft</button>}
        </fieldset>}
        {(state === 'setup' || state === 'checking'||imported&&(!localReady.current||state==='wav-checking')) && <details className="my-2 space-y-2">
          <summary className="cursor-pointer font-semibold text-accent-purple">How to start Local Whisper</summary>
          <ol className="list-decimal space-y-2 pl-4">
            <li>Install or build <strong>whisper.cpp</strong> including its whisper-server example yourself. Tested source version: v1.9.6.
              <code className="block break-all">https://github.com/ggml-org/whisper.cpp/blob/v1.9.6/examples/server/README.md</code></li>
            <li>Download a compatible GGML speech model separately. Tested English example: <code>ggml-tiny.en-q5_1.bin</code> (about 32 MB).
              <code className="block break-all">https://huggingface.co/ggerganov/whisper.cpp/blob/fb5ed9369c26eaf08392504d8446da431e0fffb9/ggml-tiny.en-q5_1.bin</code>
              <span className="block">The tested file's SHA-256:</span><code className="block break-all">c77c5766f1cef09b6b7d47f21b546cbddd4157886b3b5d6d4f709e91e66c7c2b</code></li>
            <li>Open a terminal in the folder containing the server executable and model. Replace the quoted path if the model is elsewhere.
              <strong className="mt-1 block">Windows PowerShell</strong><code className="block break-words">.\whisper-server.exe -m "ggml-tiny.en-q5_1.bin" --host 127.0.0.1 --port 8178</code>
              <strong className="mt-1 block">Linux / macOS</strong><code className="block break-words">./whisper-server -m "ggml-tiny.en-q5_1.bin" --host 127.0.0.1 --port 8178</code></li>
            <li>Keep your own trusted server running, then choose Check local model. If it is loading, wait and check again. If it is unavailable, verify the exact loopback address, the loaded model and the app's local-network permissions. Do not bind to a non-loopback address or disable browser security. Stop the server when you finish.</li>
          </ol>
          <p>These are manual setup instructions, not download or installation controls. Manus only contacts the fixed local endpoint after you choose Check or Transcribe. It cannot verify the process or its downstream handling.</p>
        </details>}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {(state==='tiny-loading'||state==='tiny-working')&&<button type="button" className={secondary} onClick={cancelTiny}>Cancel TinyASR</button>}
        {(state === 'setup' || state === 'checking') && <button title="Check optional Whisper server" type="button" className={button} disabled={state === 'checking' || !availability.available} onClick={() => run('check')}>Check local model</button>}
        {state === 'setup' && <button type="button" className={secondary} disabled={!availability.available} onClick={()=>record(true)}>Record for FreeAPI review</button>}
        {state === 'checking' && <button type="button" className={secondary} onClick={() => cancelRequest('check')}>Cancel model check</button>}
        {state === 'ready' && <>
          <button type="button" className={button} disabled={!availability.available} onClick={()=>record()}>Record microphone</button>
          <button type="button" className={secondary} onClick={() => run('check')}>Check local model again</button>
        </>}
        {(state==='setup'||state==='ready')&&<button ref={wavChooseButton} type="button" className={secondary} disabled={wavReadBusy} onClick={chooseWav}>Choose local PCM WAV</button>}
        {(state==='choosing-wav'||state==='reading-wav')&&<button type="button" className={secondary} onClick={cancelWavSelection}>Cancel WAV selection</button>}
        {state === 'starting' && <button type="button" className={secondary} onClick={discardCapture}>Cancel microphone request</button>}
        {state === 'recording' && <>
          <button type="button" className={button} onClick={finish}>Stop recording</button>
          <button type="button" className={secondary} onClick={discardCapture}>Discard recording</button>
        </>}
        {imported&&state==='review'&&!localReady.current&&<button type="button" className={button} onClick={event=>{if(importedGesture(event))void run('wav-check');}}>Check local speech model for this WAV</button>}
        {state==='wav-checking'&&<button type="button" className={secondary} onClick={()=>cancelRequest('wav-check')}>Cancel WAV model check</button>}
        {(state === 'review' || state === 'transcribing') && localReady.current && <button type="button" className={button} disabled={state === 'transcribing'} onClick={event=>{if(!importedClip.current||importedGesture(event))void run('transcribe');}}>Transcribe to draft</button>}
        {state === 'review' && <>
          <button type="button" className={secondary} onClick={event=>{if(!importedClip.current||importedGesture(event))offerFreeApiConsent();}}>Review FreeAPI cloud transfer</button>
          {playbackStatus==='idle' ? <button type="button" className={secondary} onClick={event=>{if(!importedClip.current||importedGesture(event))playRecording();}}>Play recording</button>
            : <button type="button" className={secondary} onClick={stopPlayback}>Stop playback</button>}
          <button type="button" className={secondary} onClick={discardCapture}>Discard recording</button>
        </>}
        {state === 'transcribing' && <button type="button" className={secondary} onClick={() => cancelRequest('transcribe')}>Cancel transcription</button>}
        {state === 'freeapi-consent' && <>
          <button type="button" aria-describedby={freeApiConsentId} className={button} onClick={event=>{if(event.nativeEvent.isTrusted&&(!importedClip.current||importedGesture(event)))void run('freeapi',freeApiReceipt);}}>Send this recording to FreeAPI</button>
          <button type="button" className={secondary} onClick={()=>cancelFreeApiConsent(freeApiReceipt)}>Don't send</button>
        </>}
        {state === 'freeapi-transcribing' && <button type="button" className={secondary} onClick={()=>cancelRequest('freeapi')}>Cancel FreeAPI transcription</button>}
      </div>
    </section>,document.body)}
  </div>;
}
