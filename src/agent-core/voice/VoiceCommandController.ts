


import { stt } from './stt';

export class VoiceCommandController {
  private active: boolean = false;
  private audioCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private silenceTimer: any = null;
  private isRecordingChunk: boolean = false;

  public onStateChange: (state: 'idle' | 'listening' | 'transcribing' | 'processing') => void = () => {};
  public onTranscript: (text: string) => void = () => {};
  public onCommand: (command: string) => void = () => {};

  async start() {
    if (this.active) return;
    this.active = true;
    this.onStateChange('listening');

    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const source = this.audioCtx.createMediaStreamSource(this.mediaStream);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 2048;
      source.connect(this.analyser);

      this.monitorAudio();
    } catch (e) {
      console.error('Failed to start continuous voice command', e);
      this.stop();
    }
  }

  stop() {
    this.active = false;
    this.onStateChange('idle');
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    if (this.mediaStream) this.mediaStream.getTracks().forEach(t => t.stop());
    if (this.audioCtx) this.audioCtx.close();
  }

  private monitorAudio() {
    if (!this.active || !this.analyser) return;

    const bufferLength = this.analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    const checkAudioLevel = async () => {
      if (!this.active || !this.analyser) return;

      this.analyser.getByteFrequencyData(dataArray);
      let sum = 0;
      for (let i = 0; i < bufferLength; i++) {
        sum += dataArray[i];
      }
      const average = sum / bufferLength;

      const SILENCE_THRESHOLD = 5;

      if (average > SILENCE_THRESHOLD) {
        // Someone is speaking
        if (!this.isRecordingChunk) {
           this.isRecordingChunk = true;
           await stt.startRecording();
           this.onStateChange('listening'); // Or speaking
        }
        if (this.silenceTimer) {
           clearTimeout(this.silenceTimer);
           this.silenceTimer = null;
        }
      } else {
        // Silence detected
        if (this.isRecordingChunk && !this.silenceTimer) {
           // Wait 500ms before finalizing chunk
           this.silenceTimer = setTimeout(async () => {
              this.isRecordingChunk = false;
              this.silenceTimer = null;
              this.onStateChange('transcribing');
              try {
                const res = await stt.stopRecording();
                console.log('Transcript chunk:', res.text);
                const text = res.text.trim();
                if (text) {
                  this.onTranscript(text);
                  const lower = text.toLowerCase();
                  if (lower.startsWith('manus ') || lower.startsWith('manus,') || /manus\\b/i.test(lower)) {
                     // Found wake word! Extract command
                     const idx = lower.indexOf('manus');
                     const cmd = text.slice(idx + 5).replace(/^[,.\\s]+/, '');
                     if (cmd.length > 0) {
                        this.onStateChange('processing');
                        this.onCommand(cmd);
                     }
                  }
                }
              } catch (e) {
                console.error('Transcription error', e);
              } finally {
                if (this.active) {
                   this.onStateChange('listening');
                }
              }
           }, 800); // 800ms silence threshold to be safer
        }
      }

      requestAnimationFrame(checkAudioLevel);
    };

    checkAudioLevel();
  }
}

export const voiceCommandController = new VoiceCommandController();

