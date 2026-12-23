// AudioWorklet: batch ~64 ms at a time, capturing mono with no audible feedback.
class ManusDictationProcessor extends AudioWorkletProcessor {
  constructor() { super(); this.samples = new Float32Array(1024); this.used = 0; }
  process(inputs) {
    const mono = inputs[0]?.[0];
    if (mono) for (const sample of mono) {
      this.samples[this.used++] = sample;
      if (this.used === this.samples.length) {
        this.port.postMessage(this.samples, [this.samples.buffer]);
        this.samples = new Float32Array(1024); this.used = 0;
      }
    }
    return true;
  }
}
registerProcessor('manus-local-dictation', ManusDictationProcessor);
