


import React, { useReducer, useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';

interface StreamingTextProps {
  stream?: AsyncIterable<string>;
  content?: string;
  isStreaming?: boolean;
}

type State = {
  raw: string;
  display: string;
  isThinking: boolean;
  thoughtContent: string;
};

type Action =
  | { type: 'APPEND_TOKEN'; token: string }
  | { type: 'FLUSH_BUFFER'; buffer: string }
  | { type: 'SET_CONTENT'; content: string };

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'APPEND_TOKEN':
    case 'FLUSH_BUFFER': {
      let newRaw = state.raw + (action.type === 'APPEND_TOKEN' ? action.token : action.buffer);
      // Minimal handling of <think> tags for display separation
      let display = newRaw;
      let thought = state.thoughtContent;
      let thinking = state.isThinking;

      const thinkStart = newRaw.indexOf('<think>');
      const thinkEnd = newRaw.indexOf('</think>');

      if (thinkStart !== -1) {
        thinking = true;
        if (thinkEnd !== -1) {
          thought = newRaw.substring(thinkStart + 7, thinkEnd);
          display = newRaw.substring(0, thinkStart) + newRaw.substring(thinkEnd + 8);
          thinking = false;
        } else {
          thought = newRaw.substring(thinkStart + 7);
          display = newRaw.substring(0, thinkStart);
        }
      }
      return { ...state, raw: newRaw, display, thoughtContent: thought, isThinking: thinking };
    }
    case 'SET_CONTENT':
      return { ...state, raw: action.content, display: action.content, thoughtContent: '', isThinking: false };
    default:
      return state;
  }
}

export function StreamingText({ stream, content, isStreaming }: StreamingTextProps) {
  const [state, dispatch] = useReducer(reducer, {
      raw: content || '',
      display: content || '',
      isThinking: false,
      thoughtContent: ''
  });

  const bufferRef = useRef<string>('');
  const flushScheduled = useRef(false);

  useEffect(() => {
    if (content) {
      dispatch({ type: 'SET_CONTENT', content });
    }
  }, [content]);

  useEffect(() => {
    if (!stream) return;

    let isCancelled = false;

    const consumeStream = async () => {
      try {
        for await (const chunk of stream) {
          if (isCancelled) break;
          bufferRef.current += chunk;

          if (!flushScheduled.current) {
            flushScheduled.current = true;
            requestAnimationFrame(() => {
              if (isCancelled) return;
              if (bufferRef.current.length > 0) {
                dispatch({ type: 'FLUSH_BUFFER', buffer: bufferRef.current });
                bufferRef.current = '';
              }
              flushScheduled.current = false;
            });
          }
        }
      } catch (err) {
        console.error("Stream error:", err);
      }
    };

    consumeStream();

    return () => {
      isCancelled = true;
    };
  }, [stream]);

  const [cursorVisible, setCursorVisible] = React.useState(true);
  useEffect(() => {
    if (!isStreaming) return;
    const interval = setInterval(() => {
      setCursorVisible(v => !v);
    }, 530);
    return () => clearInterval(interval);
  }, [isStreaming]);

  return (
    <div className="streaming-text relative">
      {state.thoughtContent && (
        <div className="thought-block border-l-4 border-amber-500 bg-amber-50 dark:bg-amber-950/30 p-3 mb-3 text-sm text-gray-700 dark:text-gray-300 italic rounded-r-md">
          <span className="opacity-60 mr-2">💭</span>
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {state.thoughtContent + (state.isThinking && cursorVisible ? ' ▋' : '')}
          </ReactMarkdown>
        </div>
      )}
      <div className="prose dark:prose-invert max-w-none text-sm leading-relaxed">
        <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            rehypePlugins={[rehypeHighlight]}
        >
          {state.display + (isStreaming && !state.isThinking && cursorVisible ? ' ▋' : '')}
        </ReactMarkdown>
      </div>
    </div>
  );
}

