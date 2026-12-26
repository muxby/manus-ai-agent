import { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { Mic, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { voicePanelPlacement, type VoicePanelPlacement } from './voicePanelPlacement';
import { MAX_SECONDS, VOICE_ORIGIN, VoiceRecorder, checkSpeechService, transcribeLocally, voiceCaptureAvailability, SpeechServiceError, voiceRecordingProblem } from '../../agent-core/voice/stt';

import { useAgentStore } from '../../store/useAgentStore';
import { VoiceRequestOwner } from '../../agent-core/voice/requestOwner';
import { VoicePlayback, type VoicePlaybackStatus } from '../../agent-core/voice/playback';
import { isVoiceDictationShortcut, VOICE_DICTATION_SHORTCUT_LABEL } from '../../lib/appShortcuts';

type State = 'setup' | 'checking' | 'ready' | 'starting' | 'recording' | 'review' | 'transcribing';
// The owning composer may retire its own dictation on explicit consumption.
// This handle cannot start a microphone, check a service or send speech.
export interface VoiceInputHandle { readonly discard: () => void }
export function VoiceInputButton({ onTranscription, ref }: { onTranscription: (text: string) => void; ref?:Ref<VoiceInputHandle> }) {
  const [open, setOpen] = useState(false), [state, set] = useState<State>('setup'), [error, setError] = useState('');
  const [availability,setAvailability] = useState(voiceCaptureAvailability);
  const [playbackStatus,setPlaybackStatus] = useState<VoicePlaybackStatus>('idle'), [playbackIssue,setPlaybackIssue] = useState('');
  const playback = useRef(new VoicePlayback());
  const owner = useRef<{sessionId:string|null;view:string} | null>(null);
  const requests = useRef(new VoiceRequestOwner());
  const recorder = useRef<VoiceRecorder | null>(null), audio = useRef<Blob | null>(null);
  const trigger = useRef<HTMLButtonElement>(null), group = useRef<HTMLDivElement>(null);
  const panel=useRef<HTMLElement>(null), instructionBody=useRef<HTMLDivElement>(null), panelId=useId();
  const focusedPanel=useRef(false);
  const [placement,setPlacement]=useState<VoicePanelPlacement|null>(null);
  const discard = useCallback(() => {
    requests.current.invalidate(); owner.current=null;
    playback.current.stop();
    recorder.current?.cancel(); recorder.current = null; audio.current = null;
  }, []);
  const stopPlayback=useCallback(()=>{
    playback.current.stop();
    setPlaybackStatus('idle');setPlaybackIssue('');
  },[]);
  const close = useCallback(() => { discard(); setOpen(false); setPlacement(null); set('setup'); setError('');
    setPlaybackStatus('idle');setPlaybackIssue(''); }, [discard]);
  useImperativeHandle(ref,()=>Object.freeze({discard:close}),[close]);
  const stillCurrent = useCallback((seq:number=requests.current.generation)=>{
    const selected=owner.current, current=useAgentStore.getState();
    return seq===requests.current.generation && !!selected &&
      selected.sessionId===current.currentSessionId && selected.view===current.view && current.view==='workspace';
  },[]);
  const openPanel = useCallback(()=>{
    const current=useAgentStore.getState();
    if (current.view!=='workspace') return;
    if (!stillCurrent()) {
      discard();
      owner.current={sessionId:current.currentSessionId,view:current.view};
      setAvailability(voiceCaptureAvailability());
      set('setup');setError('');setPlaybackStatus('idle');setPlaybackIssue('');
    }
    setOpen(true);
  },[discard,stillCurrent]);
  const finish = useCallback(() => {
    const active = recorder.current;
    if (!active || !stillCurrent()) return;
    recorder.current = null;
    try { audio.current = active.stop(); set('review'); }
    catch (e) { set('ready'); setError(voiceRecordingProblem(e)); }
  }, [stillCurrent]);

  useLayoutEffect(() => {
    // Cancel synchronously on the store transition, before React commits a
    // different session view. A late service or permission response cannot
    // enter the new composer even if the old DOM is still mounted.
    const off=useAgentStore.subscribe((next,previous)=>{
      if (next.currentSessionId!==previous.currentSessionId || next.view!==previous.view) close();
    });
    return ()=>{off();discard();};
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
    if(open&&instructionBody.current)instructionBody.current.scrollTop=0;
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

  async function run(kind: 'check' | 'transcribe') {
    if (!stillCurrent() || requests.current.pending || recorder.current ||
        (kind === 'transcribe' ? !audio.current : !!audio.current)) return;
    if (kind==='check') {
      const supported=voiceCaptureAvailability();setAvailability(supported);
      if (!supported.available) return;
    }
    const ticket = requests.current.begin();
    if (!ticket) return;
    const { generation: seq, controller: ctrl } = ticket;
    if (kind === 'transcribe') stopPlayback();
    const ownsRequest = () => stillCurrent(seq) && requests.current.owns(ticket);
    const timeout = window.setTimeout(() => ctrl.abort(), kind === 'check' ? 5000 : 90000);
    setError(''); set(kind === 'check' ? 'checking' : 'transcribing');
    try {
      if (kind === 'check') {
        await checkSpeechService(ctrl.signal);
        ctrl.signal.throwIfAborted();
        if (ownsRequest()) set('ready');
      } else {
        const text = await transcribeLocally(audio.current!, ctrl.signal);
        ctrl.signal.throwIfAborted();
        if (ownsRequest()) { onTranscription(text); close(); trigger.current?.focus(); }
      }
    } catch (e) {
      if (ownsRequest()) {
        const reason = e instanceof SpeechServiceError && !ctrl.signal.aborted ? e.message : 'Connection failed or timed out.';
        setError(kind === 'check'
          ? (e instanceof SpeechServiceError && e.code==='loading' ? reason : 'Local Whisper unavailable. ' + reason)
          : 'Transcription did not finish. Your draft is unchanged. ' + reason);
        set(kind === 'check' ? 'setup' : 'review');
      }
    } finally { window.clearTimeout(timeout); requests.current.finish(ticket); }
  }

  async function record() {
    if (!stillCurrent() || requests.current.pending || recorder.current || audio.current || state !== 'ready') return;
    const supported=voiceCaptureAvailability(); setAvailability(supported);
    if (!supported.available) return;
    const seq = requests.current.generation, rec = new VoiceRecorder(); recorder.current = rec;
    setError(''); set('starting');
    const failed = (e: unknown) => {
      if (!stillCurrent(seq) || recorder.current !== rec) return;
      recorder.current = null;
      audio.current = null;
      rec.cancel();
      set('ready'); setError(voiceRecordingProblem(e));
    };
    try {
      await rec.start(finish, failed);
      if (stillCurrent(seq) && recorder.current === rec) set('recording');
    } catch (e) { failed(e); }
  }
  function cancelRequest(kind: 'check' | 'transcribe') {
    if (!stillCurrent() || !requests.current.pending) return;
    requests.current.invalidate();
    set(kind === 'check' ? 'setup' : 'review');
    setError(kind === 'check' ? 'Model check cancelled. No microphone was accessed.' :
      'Transcription cancelled in Manus. The local service may finish a request it already received. Your draft is unchanged; retry or discard the recording.');
  }
  function discardCapture() {
    if (!stillCurrent()) return;
    stopPlayback();
    requests.current.invalidate();
    const active = recorder.current;
    recorder.current = null;
    audio.current = null;
    active?.cancel();
    set('ready');
    setError(state === 'starting' ?
      'Microphone request cancelled. Dismiss any open system prompt; a late granted track will be stopped.' :
      'Recording discarded. Your draft is unchanged.');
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
  const secondary = 'rounded-lg border border-border-subtle px-3 py-1.5 text-sm font-medium text-text-secondary hover:bg-hover-overlay disabled:opacity-60';
  const button = 'rounded-lg bg-accent-purple/15 px-3 py-1.5 text-sm font-medium text-accent-purple disabled:opacity-60';
  return <div className="relative flex items-center" ref={group}>
    <button type="button" ref={trigger} aria-label="Voice dictation" title={`Voice dictation (${VOICE_DICTATION_SHORTCUT_LABEL})`} aria-expanded={open} aria-controls={open?panelId:undefined}
      className="p-2.5 rounded-xl text-text-tertiary hover:text-text-secondary hover:bg-hover-overlay" onClick={() => open ? close() : openPanel()}><Mic size={18}/></button>
    {open && placement && createPortal(<section id={panelId} ref={panel} tabIndex={-1} aria-label="Local voice dictation" style={placement}
      className="fixed z-50 flex flex-col overflow-hidden rounded-xl border border-border-subtle bg-bg-secondary p-4 text-sm text-text-primary shadow-xl">
      <div className="flex shrink-0 items-center justify-between gap-2"><strong>Local voice dictation</strong><button type="button" aria-label="Close and discard recording" onClick={() => {close(); trigger.current?.focus();}}><X size={16}/></button></div>
      <div ref={instructionBody} tabIndex={0} role="group" aria-label="Voice instructions and status" className="my-2 min-h-0 overflow-y-auto overscroll-contain pr-1 text-xs text-text-secondary focus:outline-accent-purple/40">
        <div role="status">
          {state === 'setup' && <>Voice dictation uses a separate speech service, not your Ollama/Qwen chat model. No API key is needed. Manus does not install or download it. {error?'No current ready result; check again after resolving the issue.':<>The service at <code>{VOICE_ORIGIN}</code> has not been checked.</>}</>}
          {state === 'checking' && <>Checking the fixed local speech service at <code>{VOICE_ORIGIN}</code>. This does not open your microphone, download a model, or run transcription.</>}
          {state === 'ready' && <>Last local speech service check reported the model ready. No transcription has been tested. This check does not verify your microphone or the service's model identity. Record up to {MAX_SECONDS} seconds using the default microphone. You choose whether to transcribe.</>}
          {state === 'starting' && 'Waiting for microphone access…'}
          {state === 'recording' && 'Recording. Stop when you finish, or close to discard.'}
          {state === 'review' && <>Mic off. Transcribe sends this recording only to {VOICE_ORIGIN} and adds the result to your draft. It will not send a task. Manus cannot verify how the separate service handles the recording. You can play it locally first without sending audio. {playbackStatus==='starting'?'Starting local playback…':playbackStatus==='playing'?'Playing local recording…':''}</>}
          {state === 'transcribing' && 'Mic off. Waiting for the local speech service…'}
        </div>
        {availability.available===false && <p role="alert" className="mb-2 text-xs text-amber-400">{availability.reason} This check does not access your microphone.</p>}
        {error && <p role="alert" className="mb-2 text-xs text-amber-400">{error}</p>}
        {state==='review'&&playbackIssue&&<p role="alert" className="mb-2 text-xs text-amber-400">{playbackIssue}</p>}
        {(state === 'setup' || state === 'checking') && <details className="my-2 space-y-2">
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
        {(state === 'setup' || state === 'checking') && <button type="button" className={button} disabled={state === 'checking' || !availability.available} onClick={() => run('check')}>Check local model</button>}
        {state === 'checking' && <button type="button" className={secondary} onClick={() => cancelRequest('check')}>Cancel model check</button>}
        {state === 'ready' && <>
          <button type="button" className={button} disabled={!availability.available} onClick={record}>Record microphone</button>
          <button type="button" className={secondary} onClick={() => run('check')}>Check local model again</button>
        </>}
        {state === 'starting' && <button type="button" className={secondary} onClick={discardCapture}>Cancel microphone request</button>}
        {state === 'recording' && <>
          <button type="button" className={button} onClick={finish}>Stop recording</button>
          <button type="button" className={secondary} onClick={discardCapture}>Discard recording</button>
        </>}
        {(state === 'review' || state === 'transcribing') && <button type="button" className={button} disabled={state === 'transcribing'} onClick={() => run('transcribe')}>Transcribe to draft</button>}
        {state === 'review' && <>
          {playbackStatus==='idle' ? <button type="button" className={secondary} onClick={playRecording}>Play recording</button>
            : <button type="button" className={secondary} onClick={stopPlayback}>Stop playback</button>}
          <button type="button" className={secondary} onClick={discardCapture}>Discard recording</button>
        </>}
        {state === 'transcribing' && <button type="button" className={secondary} onClick={() => cancelRequest('transcribe')}>Cancel transcription</button>}
      </div>
    </section>,document.body)}
  </div>;
}
