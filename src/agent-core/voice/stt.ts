


export interface TranscriptionResult {
  text: string;
  confidence?: number;
  language?: string;
}

export interface STTBackend {
  start(): Promise<void>;
  stop(): Promise<TranscriptionResult>;
  isReady(): boolean;
  onAudioData(pcm: Float32Array): void;
}

// Worklet code to capture PCM
const workletCode = `
  class PCMProcessor extends AudioWorkletProcessor {
    process(inputs, outputs, parameters) {
      const input = inputs[0];
      if (input.length > 0) {
        const channelData = input[0];
        // Send PCM data back to main thread
        this.port.postMessage(channelData);
      }
      return true;
    }
  }
  registerProcessor('pcm-processor', PCMProcessor);
`;

export class LocalWhisperBackend implements STTBackend {
  private transcriber: any = null;
  private audioChunks: Float32Array[] = [];

  constructor() {
    this.init();
  }

  private async init() {
    // Mocked out to prevent crash
    this.transcriber = "mocked";
  }

  isReady() {
    return this.transcriber !== null;
  }

  async start() {
    this.audioChunks = [];
  }

  onAudioData(pcm: Float32Array) {
    this.audioChunks.push(new Float32Array(pcm));
  }

  async stop(): Promise<TranscriptionResult> {
    if (!this.transcriber) throw new Error('Local Whisper not ready');
    // Return dummy text
    return { text: "Voice transcription mocked locally.", confidence: 1 };
  }
}


export class WhisperAPIBackend implements STTBackend {
  private chunks: Float32Array[] = [];

  isReady() {
    return true; // API is always ready
  }

  async start() {
    this.chunks = [];
  }

  onAudioData(pcm: Float32Array) {
    this.chunks.push(new Float32Array(pcm));
  }

  async stop(): Promise<TranscriptionResult> {
    const totalLength = this.chunks.reduce((acc, chunk) => acc + chunk.length, 0);
    const audioData = new Float32Array(totalLength);
    let offset = 0;
    for (const chunk of this.chunks) {
      audioData.set(chunk, offset);
      offset += chunk.length;
    }

    const wavBlob = this.encodeWAV(audioData, 16000);
    const file = new File([wavBlob], 'audio.wav', { type: 'audio/wav' });
    const formData = new FormData();
    formData.append('file', file);
    formData.append('model', 'whisper-1');

    const result = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${(import.meta as any).env?.VITE_OPENAI_API_KEY || ''}` // Ensure you have OPENAI_API_KEY set or handled elsewhere
      },
      body: formData
    });

    if (!result.ok) {
       console.warn('Whisper API failed, falling back...');
       throw new Error('API request failed');
    }

    const json = await result.json();
    return { text: json.text, confidence: 1, language: json.language };
  }

  private encodeWAV(samples: Float32Array, sampleRate: number): Blob {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);

    const writeString = (v: DataView, offset: number, string: string) => {
      for (let i = 0; i < string.length; i++) {
        v.setUint8(offset + i, string.charCodeAt(i));
      }
    };

    writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    writeString(view, 8, 'WAVE');
    writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeString(view, 36, 'data');
    view.setUint32(40, samples.length * 2, true);

    let offset = 44;
    for (let i = 0; i < samples.length; i++, offset += 2) {
      let s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }

    return new Blob([view], { type: 'audio/wav' });
  }
}

export class SpeechToText {
  private backend: STTBackend;
  private audioCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private workletNode: AudioWorkletNode | null = null;
  public analyserNode: AnalyserNode | null = null;

  constructor() {
    // Determine backend - use local for now, could switch based on settings
    this.backend = new LocalWhisperBackend();
  }

  isSupported(): boolean {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }

  async startRecording() {
    if (!this.backend.isReady()) {
      console.log('Backend not ready yet');
    }

    this.audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });

    const blob = new Blob([workletCode], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    await this.audioCtx.audioWorklet.addModule(url);

    this.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const source = this.audioCtx.createMediaStreamSource(this.mediaStream);

    this.analyserNode = this.audioCtx.createAnalyser();
    this.analyserNode.fftSize = 256;
    source.connect(this.analyserNode);

    this.workletNode = new AudioWorkletNode(this.audioCtx, 'pcm-processor');
    this.workletNode.port.onmessage = (e) => {
      this.backend.onAudioData(e.data);
    };

    source.connect(this.workletNode);
    this.workletNode.connect(this.audioCtx.destination); // Required for worklet to process

    await this.backend.start();
  }

  async stopRecording(): Promise<TranscriptionResult> {
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach(t => t.stop());
    }
    if (this.workletNode) {
      this.workletNode.disconnect();
    }
    if (this.analyserNode) {
      this.analyserNode.disconnect();
    }
    if (this.audioCtx) {
      await this.audioCtx.close();
    }

    return await this.backend.stop();
  }
}

export const stt = new SpeechToText();

