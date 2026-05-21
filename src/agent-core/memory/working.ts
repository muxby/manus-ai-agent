
export interface MemoryMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export class WorkingMemory {
  private messages: MemoryMessage[] = [];
  private maxTokens: number;
  private summarizationThreshold = 0.8;

  constructor(maxTokens?: number) {
    this.maxTokens = maxTokens || 100000;
  }

  add(message: MemoryMessage) {
    this.messages.push(message);
  }

  getMessages(): MemoryMessage[] {
    return [...this.messages];
  }

  getLastN(n: number): MemoryMessage[] {
    return this.messages.slice(-n);
  }

  getSummary(): string {
    return this.messages
      .filter(m => m.role !== 'system')
      .map(m => `[${m.role}]: ${m.content.slice(0, 200)}`)
      .join('\n');
  }

  countTokens(): number {
    // Rough estimate: ~4 chars per token
    return Math.ceil(this.messages.reduce((sum, m) => sum + m.content.length, 0) / 4);
  }

  isNearLimit(): boolean {
    return this.countTokens() > this.maxTokens * this.summarizationThreshold;
  }

  summarize(): string {
    // Return a compressed version of older messages
    const recent = this.messages.slice(-10);
    const older = this.messages.slice(0, -10);

    if (older.length === 0) return '';

    const summary = older
      .filter(m => m.role !== 'system')
      .map(m => `${m.role}: ${m.content.slice(0, 100)}`)
      .join('\n');

    // Replace older messages with summary
    this.messages = [
      { role: 'system', content: `[Summary of previous conversation]\n${summary}` },
      ...recent,
    ];

    return summary;
  }

  clear() {
    this.messages = [];
  }

  get length(): number {
    return this.messages.length;
  }
}

