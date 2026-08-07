
import React, { useRef, useEffect } from 'react';
import { Send, Paperclip, Mic } from 'lucide-react';
import { useAgentStore } from '../../store/useAgentStore';

interface TaskInputBarProps {
  onSubmit: (message: string, files?: File[]) => void;
  isLoading?: boolean;
}

export const TaskInputBar: React.FC<TaskInputBarProps> = ({ onSubmit, isLoading = false }) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [message, setMessage] = React.useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (message.trim()) {
      onSubmit(message);
      setMessage('');
    }
  };

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height =
        Math.min(textareaRef.current.scrollHeight, 200) + 'px';
    }
  }, [message]);

  return (
    <form onSubmit={handleSubmit} className="p-4 border-t border-border-subtle bg-bg-secondary">
      <div className="flex gap-3">
        <textarea
          ref={textareaRef}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.ctrlKey) {
              handleSubmit(e as any);
            }
          }}
          placeholder="Ask Manus to do something..."
          className="flex-1 bg-bg-tertiary text-text-primary rounded px-3 py-2 border border-border-subtle focus:border-accent-purple outline-none resize-none"
          rows={1}
        />
        <div className="flex flex-col gap-2">
          <button
            type="button"
            className="p-2 hover:bg-hover-strong rounded transition"
            title="Attach file"
          >
            <Paperclip size={20} />
          </button>
          <button
            type="button"
            className="p-2 hover:bg-hover-strong rounded transition"
            title="Voice input"
          >
            <Mic size={20} />
          </button>
          <button
            type="submit"
            disabled={isLoading || !message.trim()}
            className="p-2 bg-purple-600 hover:bg-purple-700 disabled:bg-bg-tertiary rounded transition"
          >
            <Send size={20} />
          </button>
        </div>
      </div>
    </form>
  );
};

