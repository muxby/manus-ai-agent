import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Mic, X } from 'lucide-react';
import { MAX_SECONDS, MICROPHONE_ENDED, VOICE_ORIGIN, VoiceRecorder, checkSpeechService, transcribeLocally, voiceCaptureAvailability, SpeechServiceError } from '../../agent-core/voice/stt';

import { useAgentStore } from '../../store/useAgentStore';
import { VoiceRequestOwner } from '../../agent-core/voice/requestOwner';
import { isVoiceDictationShortcut, VOICE_DICTATION_SHORTCUT_LABEL } from '../../lib/appShortcuts';

function recordingProblem(error:unknown):string {
  if (error instanceof DOMException) {
    if (error.name==='NotAllowedError') return 'Microphone permission was denied. Your draft is unchanged.';
    if (error.name==='NotFoundError' || error.name==='OverconstrainedError') return 'No compatible microphone is available. Check your input device.';
    if (error.name==='NotReadableError' || error.name==='AbortError') return 'Could not start the microphone. Check whether it is in use, then try again.';
  }
  const safeMessages=[MICROPHONE_ENDED,'Microphone setup took too long. Try recording again.','This device cannot capture the required 16 kHz audio.', 'The recording was too short. Try again.','No audible input was recorded. Check your microphone.'];
  if (error instanceof Error && safeMessages.includes(error.message)) return error.message;
  return 'Microphone capture could not finish. Your draft is unchanged.';
}

type State = 'setup' | 'checking' | 'ready' | 'starting' | 'recording' | 'review' | 'transcribing';
export function VoiceInputButton({ onTranscription }: { onTranscription: (text: string) => void }) {
  const [open, setOpen] = useState(false), [state, set] = useState<State>('setup'), [error, setError] = useState('');
  const [availability,setAvailability] = useState(voiceCaptureAvailability);
  const owner = useRef<{sessionId:string|null;view:string} | null>(null);
  const requests = useRef(new VoiceRequestOwner());
  const recorder = useRef<VoiceRecorder | null>(null), audio = useRef<Blob | null>(null);
  const trigger = useRef<HTMLButtonElement>(null), group = useRef<HTMLDivElement>(null);
  const discard = useCallback(() => {
    requests.current.invalidate(); owner.current=null;
    recorder.current?.cancel(); recorder.current = null; audio.current = null;
  }, []);
  const close = useCallback(() => { discard(); setOpen(false); set('setup'); setError(''); }, [discard]);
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
      set('setup');setError('');
    }
    setOpen(true);
  },[discard,stillCurrent]);
  const finish = useCallback(() => {
    const active = recorder.current;
    if (!active || !stillCurrent()) return;
    recorder.current = null;
    try { audio.current = active.stop(); set('review'); }
    catch (e) { set('ready'); setError(recordingProblem(e)); }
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
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { close(); trigger.current?.focus(); } };
    const hidden = () => { if (document.hidden) close(); };
    const outside = (e: PointerEvent) => { if (!group.current?.contains(e.target as Node)) close(); };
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
        e.preventDefault(); openPanel(); trigger.current?.focus(); // Opens controls only; never turns on a microphone.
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
      set('ready'); setError(recordingProblem(e));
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
  const secondary = 'rounded-lg border border-border-subtle px-3 py-1.5 text-sm font-medium text-text-secondary hover:bg-hover-overlay disabled:opacity-60';
  const button = 'rounded-lg bg-accent-purple/15 px-3 py-1.5 text-sm font-medium text-accent-purple disabled:opacity-60';
  return <div className="relative flex items-center" ref={group}>
    <button type="button" ref={trigger} aria-label="Voice dictation" title={`Voice dictation (${VOICE_DICTATION_SHORTCUT_LABEL})`} aria-expanded={open}
      className="p-2.5 rounded-xl text-text-tertiary hover:text-text-secondary hover:bg-hover-overlay" onClick={() => open ? close() : openPanel()}><Mic size={18}/></button>
    {open && <section aria-label="Local voice dictation" className="absolute z-50 bottom-full right-0 mb-3 w-80 max-w-[80vw] rounded-xl border border-border-subtle bg-bg-secondary p-4 text-sm text-text-primary shadow-xl">
      <div className="flex items-center justify-between"><strong>Local voice dictation</strong><button type="button" aria-label="Close and discard recording" onClick={() => {close(); trigger.current?.focus();}}><X size={16}/></button></div>
      <div className="my-2 text-xs text-text-secondary" role="status">
        {(state === 'setup' || state === 'checking') && <>Run whisper-server with a model on your computer at <code>{VOICE_ORIGIN}</code>. No key needed. Checking does not turn on your mic.
          <details className="mt-1"><summary>How to start Local Whisper</summary><p>With whisper.cpp installed and your model downloaded, open a terminal in their folder and run:</p><code className="break-words">whisper-server -m ggml-tiny.en-q5_1.bin --host 127.0.0.1 --port 8178</code><p>On Windows use .\whisper-server.exe. Leave it running while you dictate.</p></details></>}
        {state === 'ready' && <>Local speech service reports the model is ready. No transcription has been tested. Record up to {MAX_SECONDS} seconds using the default microphone. You choose whether to transcribe.</>}
        {state === 'starting' && 'Waiting for microphone access…'}
        {state === 'recording' && 'Recording. Stop when you finish, or close to discard.'}
        {state === 'review' && <>Mic off. Transcribe sends this recording only to {VOICE_ORIGIN} and adds the result to your draft. It will not send a task.</>}
        {state === 'transcribing' && 'Mic off. Transcribing locally…'}
      </div>
      {availability.available===false && <p role="alert" className="mb-2 text-xs text-amber-400">{availability.reason} This check does not access your microphone.</p>}
      {error && <p role="alert" className="mb-2 text-xs text-amber-400">{error}</p>}
      <div className="flex flex-wrap gap-2">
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
        {state === 'review' && <button type="button" className={secondary} onClick={discardCapture}>Discard recording</button>}
        {state === 'transcribing' && <button type="button" className={secondary} onClick={() => cancelRequest('transcribe')}>Cancel transcription</button>}
      </div>
    </section>}
  </div>;
}
