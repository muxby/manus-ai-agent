
import React from 'react';
import ReactMarkdown from 'react-markdown';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { hasVerifiedLocalNoteLookupSource } from '../../agent-core/noteDigitsReport';

interface MessageItemProps {
  message: {
    role: 'user' | 'assistant';
    content: string;
    timestamp: number;
    source?: import('../../store/useTranscriptStore').TranscriptMessage['source'];
    privateNoteTask?: true;
  };
}

export const MessageItem: React.FC<MessageItemProps> = ({ message }) => {
  const isUser = message.role === 'user';

  return (
    <div className={`flex gap-3 px-4 py-3 ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`max-w-2xl rounded-xl p-4 ${
          isUser
            ? 'bg-accent-purple text-white shadow-lg shadow-accent-purple/20'
            : 'bg-bg-tertiary text-text-primary border border-border-subtle'
        } transition-all duration-200 hover:border-border-focused/30`}
      >
        {isUser ? (
          <p className="whitespace-pre-wrap">{message.content}</p>
        ) : hasVerifiedLocalNoteLookupSource(message.role,message.source,message.privateNoteTask,message.content) ? (
          <div>
            <div className="text-xs text-text-tertiary mb-2">Verified local note lookup · not model-generated</div>
            <p className="font-mono whitespace-pre-wrap select-text">{message.content}</p>
          </div>
        ) : (
          <div className="prose prose-invert prose-sm max-w-none">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              rehypePlugins={[rehypeHighlight]}
              components={{
                code({ className, children, ...props }) {
                  const match = /language-(\w+)/.exec(className || '');
                  const isInline = !match;
                  return !isInline ? (
                    <SyntaxHighlighter
                      language={match[1]}
                      PreTag="div"
                      customStyle={{
                        background: '#0D0D0F',
                        borderRadius: '0.75rem',
                        padding: '1rem',
                        margin: '0.5rem 0',
                        border: '1px solid rgba(255,255,255,0.05)',
                      }}
                    >
                      {String(children).replace(/\n$/, '')}
                    </SyntaxHighlighter>
                  ) : (
                    <code
                      className="bg-accent-purple/10 px-1.5 py-0.5 rounded-md text-sm text-accent-purple font-mono"
                      {...(props as any)}
                    >
                      {children}
                    </code>
                  );
                },
                p({ children }) {
                  return <p className="mb-2 last:mb-0">{children}</p>;
                },
                ul({ children }) {
                  return <ul className="list-disc pl-4 mb-2">{children}</ul>;
                },
                ol({ children }) {
                  return <ol className="list-decimal pl-4 mb-2">{children}</ol>;
                },
                a({ href, children }) {
                  return (
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent-purple hover:text-accent-purple/80 underline decoration-accent-purple/30 hover:decoration-accent-purple/60 transition-colors"
                    >
                      {children}
                    </a>
                  );
                },
                table({ children }) {
                  return (
                    <div className="overflow-x-auto my-2 rounded-lg border border-border-subtle">
                      <table className="min-w-full text-sm">
                        {children}
                      </table>
                    </div>
                  );
                },
                th({ children }) {
                  return (
                    <th className="px-3 py-2 bg-bg-secondary border border-border-subtle text-left font-medium text-text-secondary">
                      {children}
                    </th>
                  );
                },
                td({ children }) {
                  return (
                    <td className="px-3 py-2 border border-border-subtle text-text-secondary">
                      {children}
                    </td>
                  );
                },
                blockquote({ children }) {
                  return (
                    <blockquote className="border-l-4 border-accent-purple pl-4 italic text-text-tertiary my-2 bg-bg-secondary/50 py-2 pr-2 rounded-r">
                      {children}
                    </blockquote>
                  );
                },
              }}
            >
              {message.content}
            </ReactMarkdown>
          </div>
        )}
        <div className={`text-[10px] mt-2 font-medium uppercase tracking-wider ${isUser ? 'text-white/60' : 'text-text-tertiary'}`}>
          {new Date(message.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </div>
      </div>
    </div>
  );
};

