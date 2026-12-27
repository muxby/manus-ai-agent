import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import {
  FREEAPI_MAX_QUESTION_CHARS, FREEAPI_VISION_ENDPOINT, FreeApiVisionError,
  freeApiQuestion, prepareFreeApiStill, requestFreeApiVision, forgetFreeApiStill, type FreeApiStill,
} from './freeApiVision';

type Attempt = {
  controller: AbortController;
  question: string;
  phase: 'preparing' | 'consent' | 'sending';
  still?: FreeApiStill;
  url?: string;
};
type Stage = 'closed' | 'question' | 'preparing' | 'consent' | 'sending' | 'result';
const DEFAULT_QUESTION = 'Read the visible text in this image.';
const button = 'inline-flex items-center rounded border border-border-subtle px-2 py-1 hover:text-text-primary disabled:opacity-50';

export function FreeApiVisionPanel({ canvas, isCurrent, retireRef }: {
  canvas: HTMLCanvasElement;
  isCurrent: () => boolean;
  retireRef: { current: (() => void) | null };
}) {
  const owner = useRef<Attempt | null>(null);
  const questionRef = useRef('');
  const loaded = useRef<Attempt | null>(null);
  const reviewedImage = useRef<HTMLImageElement>(null);
  const launch = useRef<HTMLButtonElement>(null);
  const focusLaunch = useRef(false);
  const [stage, setStage] = useState<Stage>('closed');
  const [renderedAttempt, setRenderedAttempt] = useState<Attempt | null>(null);
  const [question, setQuestion] = useState('');
  const [prepared, setPrepared] = useState<{ still: FreeApiStill; url: string; question: string; attempt: Attempt } | null>(null);
  const [imageReady, setImageReady] = useState(false);
  const [message, setMessage] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);

  const invalidate = useCallback(() => {
    // Remove the exact review and image-loaded proof before abort or cleanup;
    // neither a late encoder nor provider reply can re-acquire its slot.
    const old = owner.current;
    owner.current = null;
    loaded.current = null;
    if (old) {
      forgetFreeApiStill(old.still);
      try { if (old.url) URL.revokeObjectURL(old.url); }
      catch { /* fail closed even if the host cannot dispose its object URL */ }
      finally { old.controller.abort(); }
    }
  }, []);
  const retire = useCallback(() => {
    invalidate();
    questionRef.current = '';
    focusLaunch.current = false;
    setRenderedAttempt(null); setPrepared(null); setImageReady(false); setQuestion(''); setAnswer(null); setMessage(''); setStage('closed');
  }, [invalidate]);
  useLayoutEffect(() => {
    retireRef.current = retire;
    return () => {
      if (retireRef.current === retire) retireRef.current = null;
      invalidate();
      questionRef.current = '';
    };
  }, [retireRef, retire, invalidate]);
  useLayoutEffect(() => {
    if (stage === 'closed' && focusLaunch.current) {
      focusLaunch.current = false;
      if (isCurrent()) launch.current?.focus({ preventScroll: true });
    }
  }, [stage, isCurrent]);

  function owns(attempt: Attempt) {
    return owner.current === attempt && !attempt.controller.signal.aborted && isCurrent();
  }
  function begin() {
    if (!isCurrent() || owner.current || stage !== 'closed') return;
    questionRef.current = DEFAULT_QUESTION;
    setQuestion(DEFAULT_QUESTION); setMessage(''); setAnswer(null); setStage('question');
  }
  function finish(message: string, result: string | null = null) {
    invalidate();
    setRenderedAttempt(null); setPrepared(null); setImageReady(false); setQuestion(''); questionRef.current = '';
    setAnswer(result); setMessage(message); setStage('result');
  }
  function cancel() {
    if (!isCurrent() || owner.current !== renderedAttempt) return;
    const sending = owner.current?.phase === 'sending';
    const hadResult = stage === 'result';
    retire();
    focusLaunch.current = true;
    setMessage(sending ? 'Cancelled locally. FreeAPI may already have received the still and question; cancellation cannot recall them.'
      : hadResult ? 'External result dismissed.' : 'Review cancelled. Nothing was sent by this review.');
  }
  async function review() {
    const exactQuestion = freeApiQuestion(questionRef.current);
    if (!isCurrent() || owner.current || !exactQuestion || stage !== 'question') return;
    const attempt: Attempt = { controller: new AbortController(), question: exactQuestion, phase: 'preparing' };
    owner.current = attempt;
    setRenderedAttempt(attempt); setStage('preparing'); setPrepared(null); setImageReady(false); setMessage('Preparing an immutable local copy for review…');
    try {
      const still = await prepareFreeApiStill(canvas, attempt.controller.signal);
      if (!owns(attempt)) { forgetFreeApiStill(still); return; }
      attempt.still = still;
      const url = URL.createObjectURL(still.blob);
      attempt.url = url;
      attempt.phase = 'consent';
      setPrepared({ still, url, question: attempt.question, attempt });
      setMessage('Review the exact image and question below. Nothing has been sent.');
      setStage('consent');
    } catch {
      if (owns(attempt)) finish('The snapshot could not be prepared. No request was sent.');
    }
  }
  function decoded(attempt: Attempt, image: HTMLImageElement) {
    if (!owns(attempt) || attempt.phase !== 'consent' || reviewedImage.current !== image ||
        !attempt.still || image.naturalWidth !== attempt.still.width || image.naturalHeight !== attempt.still.height ||
        image.src !== attempt.url) return;
    loaded.current = attempt;
    setImageReady(true);
  }
  async function send(event: MouseEvent<HTMLButtonElement>) {
    const attempt = prepared?.attempt;
    const image = reviewedImage.current;
    // Only a fresh explicit user activation of the confirmation button, after
    // the exact local encoded image has decoded. No implicit form submission.
    if (!event.nativeEvent.isTrusted || !attempt || renderedAttempt !== attempt || attempt.phase !== 'consent' ||
        !owns(attempt) || !attempt.still || loaded.current !== attempt || !image?.isConnected ||
        image.src !== attempt.url || image.naturalWidth !== attempt.still.width || image.naturalHeight !== attempt.still.height) return;
    attempt.phase = 'sending';
    setStage('sending'); setMessage('Sending this still and question to FreeAPI…');
    try {
      const result = await requestFreeApiVision(attempt.still, attempt.question, attempt.controller.signal,
        () => owns(attempt) && attempt.phase === 'sending');
      if (owns(attempt)) finish('External response received. It may be inaccurate; it has not been sent to your agent.', result);
    } catch (error) {
      if (owns(attempt)) finish((error instanceof FreeApiVisionError ? error.message : 'External analysis did not complete.') +
        ' If the request left this device, the provider may have received it.');
    }
  }
  return <section className="mt-3 border-t border-border-subtle pt-3" aria-label="Optional external image analysis">
    {stage === 'closed' ? <>
      <button type="button" ref={launch} className={button} onClick={begin}>Analyze via FreeAPI (optional external service)</button>
      {message && <p className="mt-2 text-sm text-text-secondary" role="status">{message}</p>}
    </> : <>
      <h3 className="text-sm font-semibold">Optional external image analysis</h3>
      <p className="mt-1 text-sm text-text-secondary">Only if you confirm below, the entire reviewed still and exact question will be sent to <span className="break-all font-mono">{FREEAPI_VISION_ENDPOINT}</span>. The service forwards input to upstream AI services; their handling and retention are not independently verified. The service will receive ordinary network metadata. No automatic redaction is applied: inspect the image and question for passwords, private conversations or customer data. Do not send private or sensitive information. Cancellation cannot recall data already sent.</p>
      {stage === 'question' && <>
        <label htmlFor="freeapi-vision-question" className="mt-3 block text-sm">Question for FreeAPI</label>
        <textarea id="freeapi-vision-question" rows={3} maxLength={FREEAPI_MAX_QUESTION_CHARS} value={question}
          onChange={event => { if (owner.current || !isCurrent()) return; questionRef.current = event.target.value; setQuestion(event.target.value); }}
          className="mt-1 block w-full resize-y rounded border border-border-subtle bg-transparent p-2 text-sm" />
        <button type="button" className={button + ' mt-2'} onClick={review} disabled={!freeApiQuestion(question)}>Review still and question (no upload)</button>
      </>}
      {prepared && (stage === 'consent' || stage === 'sending') && <>
        <p className="mt-3 text-sm text-text-secondary">Exact encoded still for this request · {prepared.still.width} × {prepared.still.height} px</p>
        <img ref={reviewedImage} src={prepared.url} alt="Exact still proposed for FreeAPI"
          className="mt-1 block max-h-[40vh] max-w-full"
          onLoad={event => decoded(prepared.attempt, event.currentTarget)}
          onError={() => { if (owns(prepared.attempt) && prepared.attempt.phase === 'consent') finish('The reviewed still could not be displayed. No request was sent.'); }} />
        <p className="mt-3 text-sm font-semibold">Exact question to send</p>
        <pre aria-label="Exact question to send" className="mt-1 whitespace-pre-wrap break-all rounded border border-border-subtle p-2 text-sm text-text-secondary">{prepared.question}</pre>
        {stage === 'consent' && <button type="button" className={button + ' mt-2'} disabled={!imageReady}
          onClick={send}>Send this still and question to FreeAPI</button>}
      </>}
      {message && <p className="mt-2 text-sm text-text-secondary" role="status">{message}</p>}
      {answer !== null && <textarea aria-label="FreeAPI image analysis result" readOnly spellCheck={false}
        rows={5} value={answer} className="mt-2 block max-h-48 w-full resize-y rounded border border-border-subtle bg-transparent p-2 text-sm" />}
      <button type="button" className={button + ' mt-2'} onClick={cancel}>{stage === 'sending' ? 'Cancel external analysis (keep snapshot)' : stage === 'result' ? 'Dismiss external analysis' : 'Cancel external review (keep snapshot)'}</button>
    </>}
  </section>;
}
