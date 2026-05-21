
import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Activity, AlertTriangle, Zap } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

interface TokenUsageDashboardProps {
  tokensUsed: { prompt: number, completion: number };
  maxContextTokens?: number;
}

const MODEL_PRICE_PER_1M = {
  prompt: 0.15,
  completion: 0.60
};

export function TokenUsageDashboard({ tokensUsed, maxContextTokens = 128000 }: TokenUsageDashboardProps) {
  const [expanded, setExpanded] = useState(false);

  const totalTokens = tokensUsed.prompt + tokensUsed.completion;
  const percentage = Math.min(100, Math.max(0, (totalTokens / maxContextTokens) * 100));

  const cost = ((tokensUsed.prompt / 1_000_000) * MODEL_PRICE_PER_1M.prompt) +
               ((tokensUsed.completion / 1_000_000) * MODEL_PRICE_PER_1M.completion);

  let progressColor = 'bg-accent-teal';
  let statusIcon = <Activity size={14} className="text-accent-teal" />;
  if (percentage > 80) {
    progressColor = 'bg-red-500';
    statusIcon = <AlertTriangle size={14} className="text-red-500" />;
  } else if (percentage > 50) {
    progressColor = 'bg-amber-500';
    statusIcon = <Activity size={14} className="text-amber-500" />;
  }

  return (
    <div className="border border-border-subtle rounded-lg bg-bg-secondary/80 backdrop-blur shadow-sm text-sm">
      <div
        className="flex items-center justify-between p-2.5 cursor-pointer hover:bg-bg-tertiary/50 transition-colors"
        onClick={() => setExpanded(!expanded)}
      >
        <div className="flex items-center gap-2">
          {statusIcon}
          <span className="font-medium text-text-secondary text-xs">Context</span>
          <span className="text-text-tertiary font-mono text-[10px]">{totalTokens.toLocaleString()} / {maxContextTokens.toLocaleString()}</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-text-tertiary font-mono text-[10px]">${cost.toFixed(4)}</span>
          {expanded ? <ChevronDown size={14} className="text-text-tertiary" /> : <ChevronRight size={14} className="text-text-tertiary" />}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="h-1 w-full bg-bg-tertiary overflow-hidden">
        <motion.div
          className={`h-full ${progressColor}`}
          initial={{ width: 0 }}
          animate={{ width: `${percentage}%` }}
          transition={{ duration: 0.5, ease: "easeOut" }}
        />
      </div>

      <AnimatePresence>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden border-t border-border-subtle"
          >
            <div className="p-3">
              <div className="grid grid-cols-2 gap-3 mb-3">
                <div className="bg-bg-tertiary p-2.5 rounded-lg border border-border-subtle">
                  <div className="text-[10px] text-text-tertiary mb-1 uppercase tracking-wider font-medium">Prompt Tokens</div>
                  <div className="font-mono text-sm text-text-primary">{tokensUsed.prompt.toLocaleString()}</div>
                </div>
                <div className="bg-bg-tertiary p-2.5 rounded-lg border border-border-subtle">
                  <div className="text-[10px] text-text-tertiary mb-1 uppercase tracking-wider font-medium">Completion Tokens</div>
                  <div className="font-mono text-sm text-text-primary">{tokensUsed.completion.toLocaleString()}</div>
                </div>
              </div>

              <div className="bg-bg-tertiary p-2.5 rounded-lg border border-border-subtle mb-3">
                <div className="flex justify-between items-center text-[10px]">
                  <span className="text-text-tertiary uppercase tracking-wider font-medium">Estimated Cost</span>
                  <span className="font-mono text-accent-teal">${cost.toFixed(4)}</span>
                </div>
              </div>

              {percentage > 80 && (
                <div className="flex items-start gap-2 bg-red-500/10 p-3 rounded-lg border border-red-500/20 text-red-400 text-xs">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                  <div>
                    <p className="font-semibold mb-1">Context window nearing limit</p>
                    <p className="opacity-80 mb-2">The agent may forget older instructions. Consider starting a new session.</p>
                    <button className="bg-red-500/20 hover:bg-red-500/30 px-3 py-1.5 rounded-md transition-colors font-medium text-[10px] uppercase tracking-wider">
                      Summarize Context
                    </button>
                  </div>
                </div>
              )}

              {percentage <= 80 && percentage > 50 && (
                <div className="flex items-start gap-2 bg-amber-500/10 p-3 rounded-lg border border-amber-500/20 text-amber-400 text-xs">
                  <Zap size={14} className="mt-0.5 shrink-0" />
                  <div>
                    <p className="font-semibold mb-1">Context usage is moderate</p>
                    <p className="opacity-80">Session is running efficiently. Monitor for long conversations.</p>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
