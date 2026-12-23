import { afterEach, describe, expect, it, vi } from 'vitest';
import { VoiceRecorder } from '../../src/agent-core/voice/stt';

function simulatedCapture(pendingPermission: boolean) {
  const stop = vi.fn();
  const stream = { getTracks: () => [{stop}] };
  let allow!: (value: typeof stream) => void;
  const getUserMedia = vi.fn(() => pendingPermission
    ? new Promise<typeof stream>(resolve => {allow = resolve;}) : Promise.resolve(stream));
  let loadWorklet!: () => void;
  const addModule = vi.fn(() => new Promise<void>(resolve => {loadWorklet = resolve;}));
  const disconnectAudioContext = vi.fn().mockResolvedValue(undefined);
  const connectSource = vi.fn();
  const Worklet = vi.fn();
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
  return {getUserMedia, stop, addModule, disconnectAudioContext, connectSource, Worklet,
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
});
