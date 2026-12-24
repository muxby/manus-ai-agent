import { afterEach, describe, expect, it, vi } from 'vitest';
import { MICROPHONE_ENDED, VoiceRecorder } from '../../src/agent-core/voice/stt';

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
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  let allow!: (value: typeof stream) => void;
  const getUserMedia = vi.fn(() => pendingPermission
    ? new Promise<typeof stream>(resolve => {allow = resolve;}) : Promise.resolve(stream));
  let loadWorklet!: () => void;
  const addModule = vi.fn(() => new Promise<void>(resolve => {loadWorklet = resolve;}));
  const disconnectAudioContext = vi.fn().mockResolvedValue(undefined);
  const connect = vi.fn();
  const connectSource = vi.fn(() => ({connect}));
  const port = {onmessage:null,close:vi.fn()};
  const disconnect=vi.fn(), connectNode=vi.fn();
  const Worklet = vi.fn(function() {return {port,disconnect,connect:connectNode};});
  class SyntheticAudioContext {
    state = 'running';
    sampleRate = 16000;
    audioWorklet = {addModule};
    resume = vi.fn().mockResolvedValue(undefined);
    close = disconnectAudioContext;
    createMediaStreamSource = connectSource;
  }
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia}});
  vi.stubGlobal('AudioContext',SyntheticAudioContext);
  vi.stubGlobal('window',{AudioContext:SyntheticAudioContext,AudioWorkletNode:Worklet});
  vi.stubGlobal('AudioWorkletNode',Worklet);
  return {getUserMedia, track, stop, addModule, disconnectAudioContext, connectSource, Worklet, port, disconnect, connectNode,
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
