


import React, { useState, useEffect, useRef } from 'react';
import { Mic, Loader2, Volume2 } from 'lucide-react';
import { stt } from '../../agent-core/voice/stt';
import { audioFeedback } from '../../agent-core/voice/AudioFeedback';

export interface VoiceInputButtonProps {
  onTranscription: (text: string) => void;
}

export const VoiceInputButton: React.FC<VoiceInputButtonProps> = ({ onTranscription }) => {
  const [state, setState] = useState<'idle' | 'recording' | 'processing'>('idle');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!stt.isSupported()) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Ctrl+Space for PTT
      if (e.ctrlKey && e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        startRecording();
      }
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.ctrlKey) {
        // If they released space or ctrl while recording via PTT
        if (state === 'recording') {
            stopRecording();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [state]);

  const drawWaveform = () => {
    if (!canvasRef.current || !stt.analyserNode) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const bufferLength = stt.analyserNode.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    stt.analyserNode.getByteFrequencyData(dataArray);

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const barWidth = (canvas.width / bufferLength) * 2.5;
    let barHeight;
    let x = 0;

    for (let i = 0; i < bufferLength; i++) {
      barHeight = dataArray[i] / 2;
      ctx.fillStyle = `rgba(168, 85, 247, ${barHeight / 100})`; // accent-purple
      ctx.fillRect(x, canvas.height - barHeight, barWidth, barHeight);
      x += barWidth + 1;
    }

    animationRef.current = requestAnimationFrame(drawWaveform);
  };

  const startRecording = async () => {
    if (state !== 'idle') return;
    audioFeedback.play('stream_start');
    try {
      await stt.startRecording();
      setState('recording');
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
      drawWaveform();
    } catch (e) {
      console.error('Failed to start recording', e);
      setState('idle');
      audioFeedback.play('error');
    }
  };

  const stopRecording = async () => {
    if (state !== 'recording') return;
    setState('processing');
    if (animationRef.current) cancelAnimationFrame(animationRef.current);
    try {
      const result = await stt.stopRecording();
      onTranscription(result.text);
      audioFeedback.play('task_complete');
    } catch (e) {
      console.error('Failed to stop/transcribe', e);
      audioFeedback.play('error');
    } finally {
      setState('idle');
    }
  };

  const handleClick = () => {
    if (state === 'idle') startRecording();
    else if (state === 'recording') stopRecording();
  };

  if (!stt.isSupported()) {
    return null; // Don't show if mic not supported
  }

  return (
    <div className="relative flex items-center">
       {state === 'recording' && (
          <div className="absolute right-full mr-3 bg-bg-secondary border border-accent-purple/20 px-3 py-1.5 rounded-xl shadow-lg flex items-center gap-3 animate-in fade-in slide-in-from-right-4">
            <div className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
            <canvas ref={canvasRef} width={60} height={20} className="opacity-80" />
            <span className="text-[10px] uppercase font-bold tracking-widest text-text-tertiary">Listening (Ctrl+Space)</span>
          </div>
       )}
       <button
          onClick={handleClick}
          disabled={state === 'processing'}
          className={`p-2.5 rounded-xl transition-all relative overflow-hidden ${
             state === 'recording' ? 'bg-red-500/10 text-red-500 border border-red-500/20 shadow-inner' :
             state === 'processing' ? 'bg-accent-purple/10 text-accent-purple border border-accent-purple/20 cursor-wait' :
             'text-text-tertiary hover:text-text-secondary hover:bg-hover-overlay border border-transparent'
          }`}
          title={state === 'idle' ? "Click to record or hold Ctrl+Space" : ""}
       >
          {state === 'idle' && <Mic size={18} />}
          {state === 'recording' && <Volume2 size={18} className="animate-pulse" />}
          {state === 'processing' && <Loader2 size={18} className="animate-spin" />}
       </button>
    </div>
  );
};

