import type { AgentEvent, ProviderTokenUsage } from '../types';

export const providerTokenCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

// Metadata is optional. Refuse malformed, partial, overflowed or inconsistent
// counts without estimating them or changing otherwise valid answer text.
export function completedTokenUsage(prompt: unknown, completion: unknown, reportedTotal?: unknown): ProviderTokenUsage | undefined {
  if (!providerTokenCount(prompt) || !providerTokenCount(completion)) return;
  const total = prompt + completion;
  if (!Number.isSafeInteger(total)) return;
  if (reportedTotal !== undefined && (!providerTokenCount(reportedTotal) || total !== reportedTotal)) return;
  return { prompt, completion, total, source:'provider-reported' };
}

const object = (value: unknown): Record<string,unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string,unknown> : undefined;

// Copy only the fixed, numeric metadata fields. No raw provider event, model
// text, response ID, headers, credentials or arbitrary properties cross IPC.
export function checkedProviderUsage(value: unknown): ProviderTokenUsage | undefined {
  const usage=object(value);
  if (!usage || usage.source!=='provider-reported' || !providerTokenCount(usage.total)) return;
  return completedTokenUsage(usage.prompt,usage.completion,usage.total);
}

export function checkedUsageEvent(event: AgentEvent): ProviderTokenUsage | undefined {
  if (event.type!=='token_usage' || event.usageSource!=='provider-reported' || !providerTokenCount(event.total)
    || !providerTokenCount(event.usageSequence) || event.usageSequence===0
    || !providerTokenCount(event.usageAttempt) || event.usageAttempt===0) return;
  return completedTokenUsage(event.prompt,event.completion,event.total);
}

export function sameUsage(a: ProviderTokenUsage, b: ProviderTokenUsage) {
  return a.prompt===b.prompt && a.completion===b.completion && a.total===b.total;
}

export function openAIUsage(value:unknown): ProviderTokenUsage | undefined {
  const usage=object(value);
  if (!usage || !providerTokenCount(usage.total_tokens)) return;
  return completedTokenUsage(usage.prompt_tokens,usage.completion_tokens,usage.total_tokens);
}

export function geminiUsage(value:unknown): ProviderTokenUsage | undefined {
  const usage=object(value);
  if (!usage || !providerTokenCount(usage.promptTokenCount) || !providerTokenCount(usage.candidatesTokenCount)
    || !providerTokenCount(usage.totalTokenCount)) return;
  // Gemini prompt includes cached input. Tool-use prompt and thinking counts
  // are separate. Only combine actual reported categories; absent optional
  // categories can be zero here only if the explicit overall total agrees.
  const tools=usage.toolUsePromptTokenCount===undefined?0:usage.toolUsePromptTokenCount;
  const thoughts=usage.thoughtsTokenCount===undefined?0:usage.thoughtsTokenCount;
  if (!providerTokenCount(tools) || !providerTokenCount(thoughts)) return;
  return completedTokenUsage(usage.promptTokenCount+tools,usage.candidatesTokenCount+thoughts,usage.totalTokenCount);
}

// The Anthropic stream uses cumulative counts, never per-delta increments.
// The locked SDK declares nullable cache and updated input categories.
export class AnthropicUsage {
  private started=false;
  private stopped=false;
  private invalid=false;
  private hasDelta=false;
  private input?: number;
  private cacheCreated=0;
  private cacheRead=0;
  private output?: number;

  observe(value:unknown) {
    const chunk=object(value);
    if (!chunk) {this.invalid=true;return;}
    if (this.stopped) {this.invalid=true;return;}
    if (chunk.type==='message_stop') {
      this.stopped=true;
      return;
    }
    const start=chunk.type==='message_start';
    if (!start && chunk.type!=='message_delta') return;
    if (start ? this.started : !this.started) {this.invalid=true;return;}
    if (start) this.started=true;
    const usage=object(start?object(chunk.message)?.usage:chunk.usage);
    if (!usage) {this.invalid=true;return;}
    if (start || usage.input_tokens!=null) {
      if (!providerTokenCount(usage.input_tokens) || (this.input!==undefined && usage.input_tokens<this.input)) {this.invalid=true;return;}
      this.input=usage.input_tokens;
    }
    for (const [field,previous] of [
      ['cache_creation_input_tokens',this.cacheCreated],['cache_read_input_tokens',this.cacheRead],
    ] as const) {
      const amount=usage[field];
      if (amount==null) continue;
      if (!providerTokenCount(amount) || amount<previous) {this.invalid=true;return;}
      if (field==='cache_creation_input_tokens') this.cacheCreated=amount;
      else this.cacheRead=amount;
    }
    // message_delta.output_tokens is cumulative. Never add start or earlier
    // deltas to the final count, and never treat a missing final value as zero.
    if (!providerTokenCount(usage.output_tokens) || (this.output!==undefined && usage.output_tokens<this.output)) {
      this.invalid=true;return;
    }
    this.output=usage.output_tokens;
    if (!start) this.hasDelta=true;
  }

  completed():ProviderTokenUsage|undefined {
    if (this.invalid || !this.started || !this.stopped || !this.hasDelta || this.input===undefined) return;
    return completedTokenUsage(this.input+this.cacheCreated+this.cacheRead,this.output);
  }
}
