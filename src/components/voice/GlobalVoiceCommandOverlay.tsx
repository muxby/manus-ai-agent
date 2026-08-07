

import React, { useEffect, useState } from 'react';
import { voiceCommandController } from '../../agent-core/voice/VoiceCommandController';
import { agentIPC } from '../../lib/tauri';
import { Mic, Loader2, Sparkles, X } from 'lucide-react';
import { audioFeedback } from '../../agent-core/voice/AudioFeedback';

export const GlobalVoiceCommandOverlay: React.FC = () => {
  const [active, setActive] = useState(false);
  const [state, setState] = useState<'idle' | 'listening' | 'transcribing' | 'processing'>('idle');
  const [transcript, setTranscript] = useState('');

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Cmd/Ctrl + Shift + Space
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === 'Space') {
        e.preventDefault();
        setActive((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    if (active) {
      voiceCommandController.onStateChange = (s) => setState(s);
      voiceCommandController.onTranscript = (text) => setTranscript(text);
      voiceCommandController.onCommand = async (cmd: string) => {
        // Start agent via IPC — Rust emits 'agent:start' → useAgentRunner runs it
        await agentIPC.start(cmd);
        setState('processing');
        // Auto-close after command starts processing
        setTimeout(() => {
          setActive(false);
        }, 3000);
      };
      voiceCommandController.start();
      audioFeedback.play('stream_start');
    } else {
      voiceCommandController.stop();
      setState('idle');
      setTranscript('');
    }
  }, [active]);

  if (!active) return null;

  return (
    <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-[100] animate-in slide-in-from-bottom-8 fade-in zoom-in-95 duration-300">
      <div className="bg-bg-secondary/90 backdrop-blur-xl border border-border-subtle shadow-2xl rounded-2xl p-4 flex items-center gap-4 min-w-[320px] max-w-lg relative overflow-hidden">
        <div
          className={`absolute inset-0 bg-gradient-to-r from-accent-purple/0 via-accent-purple/10 to-accent-teal/0 transition-opacity duration-1000 ${
            state === 'listening' ? 'opacity-100' : 'opacity-0'
          }`}
        />

        <div className="relative z-10 w-12 h-12 rounded-full bg-bg-tertiary flex items-center justify-center shrink-0">
          {state === 'listening' && (
            <React.Fragment>
              <div className="absolute inset-0 bg-accent-purple rounded-full animate-ping opacity-20" />
              <Mic size={24} className="text-accent-purple" />
            </React.Fragment>
          )}
          {state === 'transcribing' && (
            <Loader2 size={24} className="text-text-tertiary animate-spin" />
          )}
          {state === 'processing' && (
            <Sparkles size={24} className="text-accent-teal animate-pulse" />
          )}
        </div>

        <div className="relative z-10 flex-1 min-w-0">
          <div className="text-xs font-bold uppercase tracking-widest text-text-tertiary mb-1">
            {state === 'listening'
              ? 'Say "Manus"'
              : state === 'transcribing'
              ? 'Transcribing...'
              : state === 'processing'
              ? 'Thinking...'
              : 'Idle'}
          </div>
          <div className="text-sm font-medium text-text-primary truncate">
            {transcript || (
              <span className="text-text-tertiary font-normal italic">
                Waiting for wake word...
              </span>
            )}
          </div>
        </div>

        <button
          onClick={() => setActive(false)}
          className="relative z-10 p-2 text-text-tertiary hover:bg-hover-strong rounded-full hover:text-white transition-colors"
        >
          <X size={16} />
        </button>
      </div>
    </div>
  );
};
