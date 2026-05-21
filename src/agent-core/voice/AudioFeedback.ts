


export type AudioEvent = 'task_complete' | 'tool_invoke' | 'stream_start' | 'error';

class AudioFeedbackService {
  private ctx: AudioContext | null = null;
  public enabled: boolean = true;

  constructor() {
    // Try to get audio context, but wait for user interaction if needed
  }

  private getContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
    return this.ctx;
  }

  public play(event: AudioEvent) {
    if (!this.enabled) return;
    try {
      const ctx = this.getContext();
      switch (event) {
        case 'task_complete':
          this.playDing(ctx);
          break;
        case 'tool_invoke':
          this.playClick(ctx);
          break;
        case 'stream_start':
          this.playSwoosh(ctx);
          break;
        case 'error':
          this.playError(ctx);
          break;
      }
    } catch (e) {
      console.warn('Audio feedback failed:', e);
    }
  }

  private playDing(ctx: AudioContext) {
    // C5 note, sine wave, 200ms fade-out
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523.25, ctx.currentTime); // C5

    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.5, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.2);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.2);
  }

  private playClick(ctx: AudioContext) {
    // white noise burst, 50ms
    const bufferSize = ctx.sampleRate * 0.05; // 50ms
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const noiseource = ctx.createBufferSource();
    noiseource.buffer = buffer;

    const gain = ctx.createGain();
    // Quick fade out
    gain.gain.setValueAtTime(0.2, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.05);

    // lowpass filter to make it sound like a dull click
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1000;

    noiseource.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    noiseource.start(ctx.currentTime);
  }

  private playSwoosh(ctx: AudioContext) {
    // frequency sweep 200Hz→800Hz, 300ms
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(200, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(800, ctx.currentTime + 0.3);

    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.3, ctx.currentTime + 0.1);
    gain.gain.linearRampToValueAtTime(0.001, ctx.currentTime + 0.3);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.3);
  }

  private playError(ctx: AudioContext) {
    // minor chord, 400ms
    const baseFreq = 220; // A3
    const freqs = [baseFreq, baseFreq * Math.pow(2, 3/12), baseFreq * Math.pow(2, 7/12)]; // minor triad

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0, ctx.currentTime);
    masterGain.gain.linearRampToValueAtTime(0.4, ctx.currentTime + 0.05);
    masterGain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    masterGain.connect(ctx.destination);

    freqs.forEach(f => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1000, ctx.currentTime);
      filter.frequency.exponentialRampToValueAtTime(100, ctx.currentTime + 0.4);

      osc.frequency.value = f;
      osc.connect(filter);
      filter.connect(masterGain);

      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.4);
    });
  }
}

export const audioFeedback = new AudioFeedbackService();

