import { afterEach, describe, expect, it, vi } from 'vitest';
import { MICROPHONE_ENDED, VoiceRecorder, VoiceCaptureSetupError, VoiceInputRequestError, voiceRecordingProblem } from '../../src/agent-core/voice/stt';

function simulatedCapture(pendingPermission: boolean) {
  class InertTrack extends EventTarget {
    readyState:'live'|'ended' = 'live';
    stop = vi.fn(() => {this.readyState='ended';});
    end(dispatch=true) {
      this.readyState='ended';
      if(dispatch)this.dispatchEvent(new Event('ended'));
    }
  }
  const track = new InertTrack();
  const stop = track.stop;
  const getAudioTracks=vi.fn(()=>[track]);
  const stream = { getTracks: () => [track], getAudioTracks };
  let allow!: (value: typeof stream) => void;
  const getUserMedia = vi.fn(() => pendingPermission
    ? new Promise<typeof stream>(resolve => {allow = resolve;}) : Promise.resolve(stream));
  let loadWorklet!: () => void;
  const addModule = vi.fn(() => new Promise<void>(resolve => {loadWorklet = resolve;}));
  const disconnectAudioContext = vi.fn().mockResolvedValue(undefined);
  const resume=vi.fn().mockResolvedValue(undefined);
  const connect = vi.fn();
  const connectSource = vi.fn(() => ({connect}));
  const port = {onmessage:null,close:vi.fn()};
  const disconnect=vi.fn(), connectNode=vi.fn();
  const Worklet = vi.fn(function() {return {port,disconnect,connect:connectNode};});
  class SyntheticAudioContext {
    state = 'running';
    sampleRate = 16000;
    audioWorklet = {addModule};
    resume = resume;
    close = disconnectAudioContext;
    createMediaStreamSource = connectSource;
  }
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia}});
  vi.stubGlobal('AudioContext',SyntheticAudioContext);
  vi.stubGlobal('window',{AudioContext:SyntheticAudioContext,AudioWorkletNode:Worklet});
  vi.stubGlobal('AudioWorkletNode',Worklet);
  return {getUserMedia, getAudioTracks, track, stop, resume, addModule, disconnectAudioContext, connectSource, Worklet, port, disconnect, connectNode,
    allow:() => allow(stream), ready:() => loadWorklet()};
}
afterEach(() => {vi.unstubAllGlobals();vi.useRealTimers();});

describe('microphone initialization lifetime', () => {
  it('ends a granted synthetic track when worklet initialization times out', async () => {
    vi.useFakeTimers();
    const audio = simulatedCapture(false);
    const recorder = new VoiceRecorder();
    const start = recorder.start(vi.fn()).catch(error => error);
    await vi.advanceTimersByTimeAsync(0);
    expect(audio.addModule).toHaveBeenCalledOnce();
    expect(audio.stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15_000);
    expect((await start).message).toMatch(/setup took too long/);
    expect(audio.stop).toHaveBeenCalledOnce();
    expect(audio.disconnectAudioContext).toHaveBeenCalledOnce();
    audio.ready(); // Late load cannot recreate a node or resume recording.
    await vi.advanceTimersByTimeAsync(0);
    expect(audio.Worklet).not.toHaveBeenCalled();
    expect(audio.connectSource).not.toHaveBeenCalled();
  });

  it('rejects promptly on Cancel while waiting for permission and stops a late granted track', async () => {
    const audio = simulatedCapture(true);
    const recorder = new VoiceRecorder();
    const start = recorder.start(vi.fn()).catch(error => error);
    expect(audio.getUserMedia).toHaveBeenCalledOnce();
    recorder.cancel();
    expect((await start).name).toBe('AbortError');
    expect(audio.disconnectAudioContext).toHaveBeenCalledOnce();
    expect(audio.stop).not.toHaveBeenCalled();
    audio.allow();
    await vi.waitFor(() => expect(audio.stop).toHaveBeenCalledOnce());
    expect(audio.addModule).not.toHaveBeenCalled();
    expect(audio.Worklet).not.toHaveBeenCalled();
  });

  it('ends the acquired track immediately on Cancel while waiting for the worklet', async () => {
    const audio = simulatedCapture(false);
    const recorder = new VoiceRecorder();
    const start = recorder.start(vi.fn()).catch(error => error);
    await vi.waitFor(() => expect(audio.addModule).toHaveBeenCalledOnce());
    recorder.cancel();
    expect((await start).name).toBe('AbortError');
    expect(audio.stop).toHaveBeenCalledOnce();
    audio.ready();
    await Promise.resolve();
    expect(audio.Worklet).not.toHaveBeenCalled();
  });
  it('discards a granted track that ends while worklet startup is pending',async()=>{
    const audio=simulatedCapture(false);
    const recorder=new VoiceRecorder();
    const interrupted=vi.fn();
    const start=recorder.start(vi.fn(),interrupted).catch(error=>error);
    await vi.waitFor(()=>expect(audio.addModule).toHaveBeenCalledOnce());
    audio.track.end();
    expect((await start).message).toBe(MICROPHONE_ENDED);
    expect(interrupted).toHaveBeenCalledOnce();
    expect(interrupted.mock.calls[0][0].message).toBe(MICROPHONE_ENDED);
    expect(audio.stop).toHaveBeenCalledOnce();
    expect(audio.disconnectAudioContext).toHaveBeenCalledOnce();
    audio.ready();
    await Promise.resolve();
    expect(audio.Worklet).not.toHaveBeenCalled();
  });

  it('stops and discards an active capture when permission or device access ends',async()=>{
    const audio=simulatedCapture(false);
    const recorder=new VoiceRecorder();
    const interrupted=vi.fn(), limit=vi.fn();
    const start=recorder.start(limit,interrupted);
    await vi.waitFor(()=>expect(audio.addModule).toHaveBeenCalledOnce());
    audio.ready();
    await start;
    expect(audio.Worklet).toHaveBeenCalledOnce();
    expect(audio.connectNode).toHaveBeenCalledOnce();
    audio.track.end();
    audio.track.end();
    expect(interrupted).toHaveBeenCalledOnce();
    expect(interrupted.mock.calls[0][0].message).toBe(MICROPHONE_ENDED);
    expect(audio.stop).toHaveBeenCalledOnce();
    expect(audio.disconnectAudioContext).toHaveBeenCalledOnce();
    expect(audio.port.close).toHaveBeenCalledOnce();
    expect(audio.port.onmessage).toBeNull();
    expect(audio.disconnect).toHaveBeenCalledOnce();
    expect(limit).not.toHaveBeenCalled();
    expect(()=>recorder.stop()).toThrow(MICROPHONE_ENDED);
  });

  it('rejects an already ended track without creating a worklet',async()=>{
    const audio=simulatedCapture(false);
    audio.track.end(false);
    const recorder=new VoiceRecorder();
    await expect(recorder.start(vi.fn())).rejects.toThrow(MICROPHONE_ENDED);
    expect(audio.stop).toHaveBeenCalledOnce();
    expect(audio.addModule).not.toHaveBeenCalled();
    expect(audio.Worklet).not.toHaveBeenCalled();
  });

  it('does not publish a partial capture when Stop precedes a queued ended event',async()=>{
    const audio=simulatedCapture(false);
    const recorder=new VoiceRecorder();
    const interrupted=vi.fn();
    const start=recorder.start(vi.fn(),interrupted);
    await vi.waitFor(()=>expect(audio.addModule).toHaveBeenCalledOnce());
    audio.ready();
    await start;
    audio.track.end(false);
    expect(()=>recorder.stop()).toThrow(MICROPHONE_ENDED);
    audio.track.end();
    expect(interrupted).not.toHaveBeenCalled();
    expect(audio.stop).toHaveBeenCalledOnce();
  });
});

// The real recorder receives only synthetic inert browser API failures here.
// These tests prove categorization/cleanup, not successful live recording.
describe('fixed local capture setup failure diagnostics',()=>{
  const PRIVATE='synthetic device-id /private/user/mic';
  const safe=(error:unknown,stage:string,message:string)=>{
    expect(error).toBeInstanceOf(VoiceCaptureSetupError);
    expect(error).toMatchObject({stage,message});
    expect(voiceRecordingProblem(error)).toBe(message);
    expect(JSON.stringify(error)).not.toContain(PRIVATE);
    expect((error as Error).stack).not.toContain(PRIVATE);
    expect(error).not.toHaveProperty('cause');
  };
  const messages={
    construct:'Audio capture could not initialize the required 16 kHz audio context. Your draft is unchanged.',
    resume:'The audio context could not start. Check audio output availability, then try again. Your draft is unchanged.',
    input:'The microphone request failed before capture. Check microphone access, then try again. Your draft is unchanged.',
    track:'The microphone track could not be initialized. Your draft is unchanged.',
    worklet:'The recording audio processor could not be loaded. Your draft is unchanged.',
    graph:'The recording audio graph could not start. Your draft is unchanged.',
  };
  const errorFrom=async()=>new VoiceRecorder().start(vi.fn()).then(()=>{throw new Error('unexpected synthetic start');},error=>error);
  it('classifies the actual AudioContext constructor failure without requesting a microphone',async()=>{
    const audio=simulatedCapture(false);
    vi.stubGlobal('AudioContext',class {constructor(){throw new DOMException(PRIVATE,'NotSupportedError');}});
    safe(await errorFrom(),'context-create',messages.construct);
    expect(audio.getUserMedia).not.toHaveBeenCalled();expect(audio.addModule).not.toHaveBeenCalled();
    expect(audio.disconnectAudioContext).not.toHaveBeenCalled();
  });
  it('classifies synchronous resume failure without requesting a microphone',async()=>{
    const audio=simulatedCapture(false);audio.resume.mockImplementationOnce(()=>{throw new TypeError(PRIVATE);});
    safe(await errorFrom(),'context-resume',messages.resume);
    expect(audio.getUserMedia).not.toHaveBeenCalled();expect(audio.disconnectAudioContext).toHaveBeenCalledOnce();
  });
  it('classifies rejected resume and stops a granted track before loading worklet',async()=>{
    const audio=simulatedCapture(false);audio.resume.mockRejectedValueOnce(new DOMException(PRIVATE,'InvalidStateError'));
    safe(await errorFrom(),'context-resume',messages.resume);
    expect(audio.stop).toHaveBeenCalledOnce();expect(audio.disconnectAudioContext).toHaveBeenCalledOnce();
    expect(audio.addModule).not.toHaveBeenCalled();
  });
  it('classifies an unknown microphone request failure without retaining raw exception',async()=>{
    const audio=simulatedCapture(false);audio.getUserMedia.mockRejectedValueOnce(new Error(PRIVATE));
    safe(await errorFrom(),'input-request',messages.input);
    expect(audio.stop).not.toHaveBeenCalled();expect(audio.disconnectAudioContext).toHaveBeenCalledOnce();
    expect(audio.addModule).not.toHaveBeenCalled();
  });
  it.each([
    ['NotAllowedError','Microphone permission was denied. Your draft is unchanged.'],
    ['NotFoundError','No compatible microphone is available. Check your input device.'],
    ['OverconstrainedError','No compatible microphone is available. Check your input device.'],
    ['NotReadableError','Could not start the microphone. Check whether it is in use, then try again.'],
    ['AbortError','Could not start the microphone. Check whether it is in use, then try again.'],
  ])('preserves known %s category but drops device exception details',async(name,message)=>{
    const audio=simulatedCapture(false);audio.getUserMedia.mockRejectedValueOnce(new DOMException(PRIVATE,name));
    const error=await errorFrom();expect(error).toBeInstanceOf(DOMException);expect(error.name).toBe(name);
    expect(error.message).toBe('Microphone setup did not finish.');expect(voiceRecordingProblem(error)).toBe(message);
    expect(audio.disconnectAudioContext).toHaveBeenCalledOnce();expect(audio.addModule).not.toHaveBeenCalled();
  });
  it.each([
    ['SecurityError','Microphone access was blocked by a browser security restriction. Your draft is unchanged.'],
    ['InvalidStateError','This app window could not start microphone access in its current state. Your draft is unchanged.'],
    ['TypeError','The browser rejected the microphone request. Check app microphone support, then try again. Your draft is unchanged.'],
    ['NotSupportedError','This browser or platform does not support the requested microphone capture. Your draft is unchanged.'],
    ['UnknownError','The browser reported an unknown microphone request failure. Your draft is unchanged.'],
    ['TimeoutError','The browser timed out requesting microphone access. Your draft is unchanged.'],
  ])('reports fixed %s input request category without raw details',async(code,message)=>{
    const audio=simulatedCapture(false);
    audio.getUserMedia.mockRejectedValueOnce(code==='TypeError'?new TypeError(PRIVATE):new DOMException(PRIVATE,code));
    const error=await errorFrom();expect(error).toBeInstanceOf(VoiceInputRequestError);
    expect(error).toMatchObject({code,message});expect(voiceRecordingProblem(error)).toBe(message);
    expect(JSON.stringify(error)).not.toContain(PRIVATE);expect(error.stack).not.toContain(PRIVATE);expect(error).not.toHaveProperty('cause');
    error.message=PRIVATE;expect(voiceRecordingProblem(error)).toBe(message);
    expect(audio.disconnectAudioContext).toHaveBeenCalledOnce();expect(audio.addModule).not.toHaveBeenCalled();
  });
  it('recognizes fixed names from a different JavaScript realm without trusting error text',async()=>{
    const audio=simulatedCapture(false);
    const {runInNewContext}=await import('node:vm');
    const foreign=runInNewContext('Object.assign(new Error("synthetic other-realm device"),{name:"NotFoundError"})');
    expect(foreign).not.toBeInstanceOf(Error);expect(foreign).not.toBeInstanceOf(DOMException);
    audio.getUserMedia.mockRejectedValueOnce(foreign);
    const error=await errorFrom();expect(error).toBeInstanceOf(DOMException);expect(error.name).toBe('NotFoundError');
    expect(voiceRecordingProblem(error)).toBe('No compatible microphone is available. Check your input device.');expect(error.message).toBe('Microphone setup did not finish.');
  });
  it('does not misclassify context constructor NotFoundError as a microphone input failure',async()=>{
    const audio=simulatedCapture(false);vi.stubGlobal('AudioContext',class {constructor(){throw new DOMException(PRIVATE,'NotFoundError');}});
    safe(await errorFrom(),'context-create',messages.construct);
    expect(audio.getUserMedia).not.toHaveBeenCalled();expect(audio.addModule).not.toHaveBeenCalled();
  });
  it('does not misclassify synchronous resume NotAllowedError as microphone permission denied',async()=>{
    const audio=simulatedCapture(false);audio.resume.mockImplementationOnce(()=>{throw new DOMException(PRIVATE,'NotAllowedError');});
    safe(await errorFrom(),'context-resume',messages.resume);
    expect(audio.getUserMedia).not.toHaveBeenCalled();expect(audio.disconnectAudioContext).toHaveBeenCalledOnce();
  });
  it('does not misclassify an async resume AbortError as a failed microphone request',async()=>{
    const audio=simulatedCapture(false);audio.resume.mockRejectedValueOnce(new DOMException(PRIVATE,'AbortError'));
    safe(await errorFrom(),'context-resume',messages.resume);
    expect(audio.getUserMedia).toHaveBeenCalledOnce();expect(audio.stop).toHaveBeenCalledOnce();expect(audio.addModule).not.toHaveBeenCalled();
  });
  it('does not misclassify worklet NotReadableError as a microphone input failure',async()=>{
    const audio=simulatedCapture(false);audio.addModule.mockRejectedValueOnce(new DOMException(PRIVATE,'NotReadableError'));
    safe(await errorFrom(),'worklet-load',messages.worklet);
    expect(audio.getUserMedia).toHaveBeenCalledOnce();expect(audio.stop).toHaveBeenCalledOnce();expect(audio.disconnectAudioContext).toHaveBeenCalledOnce();
  });
  it('does not misclassify graph NotAllowedError after a granted microphone',async()=>{
    const audio=simulatedCapture(false);audio.addModule.mockResolvedValueOnce(undefined);audio.connectSource.mockImplementationOnce(()=>{throw new DOMException(PRIVATE,'NotAllowedError');});
    safe(await errorFrom(),'graph-connect',messages.graph);
    expect(audio.stop).toHaveBeenCalledOnce();expect(audio.port.close).toHaveBeenCalledOnce();
  });
  it('never inspects arbitrary exception name outside the input boundary',async()=>{
    const audio=simulatedCapture(false),name=vi.fn(()=>{throw new Error(PRIVATE);});
    audio.resume.mockRejectedValueOnce({get name(){return name();}});
    safe(await errorFrom(),'context-resume',messages.resume);expect(name).not.toHaveBeenCalled();expect(audio.stop).toHaveBeenCalledOnce();
  });
  it('unknown or throwing exception name cannot become a displayed category',async()=>{
    const audio=simulatedCapture(false);audio.getUserMedia.mockRejectedValueOnce({get name(){throw new Error(PRIVATE);}});
    safe(await errorFrom(),'input-request',messages.input);
  });
  it('classifies microphone track setup failure and stops all granted tracks',async()=>{
    const audio=simulatedCapture(false);audio.getAudioTracks.mockImplementationOnce(()=>{throw new Error(PRIVATE);});
    safe(await errorFrom(),'track-setup',messages.track);
    expect(audio.stop).toHaveBeenCalledOnce();expect(audio.disconnectAudioContext).toHaveBeenCalledOnce();
    expect(audio.addModule).not.toHaveBeenCalled();
  });
  it('classifies audio worklet load failure and immediately releases capture',async()=>{
    const audio=simulatedCapture(false);audio.addModule.mockRejectedValueOnce(new Error(PRIVATE));
    safe(await errorFrom(),'worklet-load',messages.worklet);
    expect(audio.stop).toHaveBeenCalledOnce();expect(audio.disconnectAudioContext).toHaveBeenCalledOnce();
    expect(audio.Worklet).not.toHaveBeenCalled();
  });
  it('classifies a partially constructed graph failure and closes its port',async()=>{
    const audio=simulatedCapture(false);audio.addModule.mockResolvedValueOnce(undefined);
    audio.connectSource.mockImplementationOnce(()=>{throw new Error(PRIVATE);});
    safe(await errorFrom(),'graph-connect',messages.graph);
    expect(audio.stop).toHaveBeenCalledOnce();expect(audio.disconnectAudioContext).toHaveBeenCalledOnce();
    expect(audio.port.close).toHaveBeenCalledOnce();expect(audio.port.onmessage).toBeNull();expect(audio.disconnect).toHaveBeenCalledOnce();
  });
  it('does not display an arbitrary error message, including mutated typed message text',()=>{
    const error=new VoiceCaptureSetupError('context-create');error.message=PRIVATE;
    expect(voiceRecordingProblem(error)).toBe(messages.construct);
    expect(voiceRecordingProblem(new Error(PRIVATE))).toBe('Microphone capture could not finish. Your draft is unchanged.');
  });
});
