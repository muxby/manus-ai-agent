import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, X } from 'lucide-react';
import { MAX_SECONDS, VOICE_ORIGIN, VoiceRecorder, checkSpeechService, transcribeLocally } from '../../agent-core/voice/stt';

type State = 'setup' | 'checking' | 'ready' | 'starting' | 'recording' | 'review' | 'transcribing';
export function VoiceInputButton({ onTranscription }: { onTranscription: (text: string) => void }) {
  const [open, setOpen] = useState(false), [state, set] = useState<State>('setup'), [error, setError] = useState('');
  const generation = useRef(0), request = useRef<AbortController | null>(null);
  const recorder = useRef<VoiceRecorder | null>(null), audio = useRef<Blob | null>(null);
  const trigger = useRef<HTMLButtonElement>(null), group = useRef<HTMLDivElement>(null);
  const discard = useCallback(() => {
    generation.current++; request.current?.abort(); request.current = null;
    recorder.current?.cancel(); recorder.current = null; audio.current = null;
  }, []);
  const close = useCallback(() => { discard(); setOpen(false); set('setup'); setError(''); }, [discard]);
  const finish = useCallback(() => {
    const active = recorder.current;
    if (!active) return;
    recorder.current = null;
    try { audio.current = active.stop(); set('review'); }
    catch (e) { set('ready'); setError(e instanceof Error ? e.message : 'Could not capture audio.'); }
  }, []);

  useEffect(() => () => discard(), [discard]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { close(); trigger.current?.focus(); } };
    const hidden = () => { if (document.hidden) close(); };
    const outside = (e: PointerEvent) => { if (!group.current?.contains(e.target as Node)) close(); };
    document.addEventListener('keydown', key); document.addEventListener('visibilitychange', hidden);
    document.addEventListener('pointerdown', outside, true);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('visibilitychange', hidden);
      document.removeEventListener('pointerdown', outside, true); };
  }, [open, close]);
  useEffect(() => {
    if (state !== 'recording') return;
    const timeout = window.setTimeout(finish, MAX_SECONDS * 1000);
    return () => window.clearTimeout(timeout);
  }, [state, finish]);
  useEffect(() => {
    const hotkey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.code === 'Space' && !e.repeat && !document.querySelector('[aria-modal="true"]')) {
        e.preventDefault(); setOpen(true); trigger.current?.focus(); // Opens controls only; never turns on a microphone.
      }
    };
    window.addEventListener('keydown', hotkey); return () => window.removeEventListener('keydown', hotkey);
  }, []);

  async function run(kind: 'check' | 'transcribe') {
    if (request.current || (kind === 'transcribe' && !audio.current)) return;
    const seq = generation.current, ctrl = new AbortController(); request.current = ctrl;
    const timeout = window.setTimeout(() => ctrl.abort(), kind === 'check' ? 5000 : 90000);
    setError(''); set(kind === 'check' ? 'checking' : 'transcribing');
    try {
      if (kind === 'check') {
        await checkSpeechService(ctrl.signal);
        if (seq === generation.current) set('ready');
      } else {
        const text = await transcribeLocally(audio.current!, ctrl.signal);
        if (seq === generation.current) { onTranscription(text); close(); trigger.current?.focus(); }
      }
    } catch (e) {
      if (seq === generation.current) {
        const reason = e instanceof Error && !(e instanceof TypeError) && !ctrl.signal.aborted ? e.message : 'Connection failed or timed out.';
        setError(kind === 'check' ? 'Local Whisper unavailable. Start it with a speech model, then check again. ' + reason :
          'Transcription did not finish. Your draft is unchanged. ' + reason);
        set(kind === 'check' ? 'setup' : 'review');
      }
    } finally { window.clearTimeout(timeout); if (request.current === ctrl) request.current = null; }
  }

  async function record() {
    if (recorder.current || state !== 'ready') return;
    const seq = generation.current, rec = new VoiceRecorder(); recorder.current = rec;
    setError(''); set('starting');
    try { await rec.start(finish); if (seq === generation.current && recorder.current === rec) set('recording'); }
    catch (e) {
      if (seq === generation.current) { recorder.current = null; set('ready');
        setError(e instanceof DOMException && e.name === 'NotAllowedError' ? 'Microphone permission was denied. Your draft is unchanged.'
          : e instanceof Error ? e.message : 'Microphone could not start.'); }
    }
  }
  const button = 'rounded-lg bg-accent-purple/15 px-3 py-1.5 text-sm font-medium text-accent-purple disabled:opacity-60';
  return <div className="relative flex items-center" ref={group}>
    <button type="button" ref={trigger} aria-label="Voice dictation" title="Voice dictation (Ctrl+Space)" aria-expanded={open}
      className="p-2.5 rounded-xl text-text-tertiary hover:text-text-secondary hover:bg-hover-overlay" onClick={() => open ? close() : setOpen(true)}><Mic size={18}/></button>
    {open && <section aria-label="Local voice dictation" className="absolute z-50 bottom-full right-0 mb-3 w-80 max-w-[80vw] rounded-xl border border-border-subtle bg-bg-secondary p-4 text-sm text-text-primary shadow-xl">
      <div className="flex items-center justify-between"><strong>Local voice dictation</strong><button type="button" aria-label="Close and discard recording" onClick={() => {close(); trigger.current?.focus();}}><X size={16}/></button></div>
      <div className="my-2 text-xs text-text-secondary" role="status">
        {(state === 'setup' || state === 'checking') && <>Run whisper-server with a model on your computer at <code>{VOICE_ORIGIN}</code>. No key needed. Checking does not turn on your mic.
          <details className="mt-1"><summary>How to start Local Whisper</summary><p>With whisper.cpp installed and your model downloaded, open a terminal in their folder and run:</p><code className="break-words">whisper-server -m ggml-tiny.en-q5_1.bin --host 127.0.0.1 --port 8178</code><p>On Windows use .\whisper-server.exe. Leave it running while you dictate.</p></details></>}
        {state === 'ready' && <>Model ready. Record up to {MAX_SECONDS} seconds. You choose whether to transcribe.</>}
        {state === 'starting' && 'Waiting for microphone access…'}
        {state === 'recording' && 'Recording. Stop when you finish, or close to discard.'}
        {state === 'review' && <>Mic off. Transcribe sends this recording only to {VOICE_ORIGIN} and adds the result to your draft. It will not send a task.</>}
        {state === 'transcribing' && 'Mic off. Transcribing locally…'}
      </div>
      {error && <p role="alert" className="mb-2 text-xs text-amber-400">{error}</p>}
      {(state === 'setup' || state === 'checking') && <button type="button" className={button} disabled={state === 'checking'} onClick={() => run('check')}>Check local model</button>}
      {state === 'ready' && <button type="button" className={button} onClick={record}>Record microphone</button>}
      {state === 'recording' && <button type="button" className={button} onClick={finish}>Stop recording</button>}
      {(state === 'review' || state === 'transcribing') && <button type="button" className={button} disabled={state === 'transcribing'} onClick={() => run('transcribe')}>Transcribe to draft</button>}
    </section>}
  </div>;
}
