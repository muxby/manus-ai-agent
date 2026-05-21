


export class Blackboard {
  private store: Map<string, { value: unknown, writtenBy: string, timestamp: number }> = new Map();
  private subscribers: Map<string, Array<(value: unknown) => void>> = new Map();

  set(key: string, value: unknown, writtenBy: string): void {
    this.store.set(key, { value, writtenBy, timestamp: Date.now() });
    const callbacks = this.subscribers.get(key) || [];
    for (const callback of callbacks) {
      try {
        callback(value);
      } catch (err) {
        console.error(`Error in blackboard subscriber for key ${key}:`, err);
      }
    }
  }

  get(key: string): unknown | undefined {
    return this.store.get(key)?.value;
  }

  getMetadata(key: string): { writtenBy: string, timestamp: number } | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    return { writtenBy: entry.writtenBy, timestamp: entry.timestamp };
  }

  getAll(): Record<string, unknown> {
    const all: Record<string, unknown> = {};
    for (const [key, entry] of this.store.entries()) {
      all[key] = entry.value;
    }
    return all;
  }

  subscribe(key: string, callback: (value: unknown) => void): () => void {
    const callbacks = this.subscribers.get(key) || [];
    callbacks.push(callback);
    this.subscribers.set(key, callbacks);

    // Call immediately if a value already exists
    if (this.store.has(key)) {
      try {
        callback(this.store.get(key)!.value);
      } catch (err) {
        console.error(`Error in blackboard subscriber for key ${key}:`, err);
      }
    }

    return () => {
      const currentCallbacks = this.subscribers.get(key) || [];
      this.subscribers.set(key, currentCallbacks.filter(c => c !== callback));
    };
  }

  clear(): void {
    this.store.clear();
    this.subscribers.clear();
  }
}

