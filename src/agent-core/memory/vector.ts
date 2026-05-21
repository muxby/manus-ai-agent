
import { VectorStore, MemoryRecord } from '../../db/vector';

export class VectorMemory {
  private vectorStore: VectorStore;
  private initialized = false;

  constructor(store?: VectorStore) {
    this.vectorStore = store || new VectorStore();
  }

  async init() {
    if (this.initialized) return;
    try {
      await this.vectorStore.open();
      this.initialized = true;
    } catch (e) {
      console.warn('VectorMemory init failed:', e);
    }
  }

  async storeMemory(content: string, metadata: Record<string, any> = {}) {
    await this.init();
    const id = `mem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    // Use simple hash-based embedding if real embedding unavailable
    const embedding = this.simpleEmbed(content);

    await this.vectorStore.upsert([{
      id,
      session_id: metadata.sessionId || 'default',
      content,
      embedding,
      source: metadata.source || 'agent',
      metadata: JSON.stringify(metadata),
      created_at: Date.now(),
    }]);
  }

  async retrieve(query: string, topK: number = 5): Promise<MemoryRecord[]> {
    await this.init();
    const embedding = this.simpleEmbed(query);
    try {
      const results = await this.vectorStore.search(embedding, topK);
      return results.map((r: any) => ({
        id: r.id,
        session_id: r.session_id,
        content: r.content,
        embedding: r.vector || [],
        source: r.source,
        metadata: r.metadata,
        created_at: r.created_at,
      }));
    } catch {
      return [];
    }
  }

  async deleteBySession(sessionId: string) {
    await this.init();
    await this.vectorStore.deleteBySession(sessionId);
  }

  private simpleEmbed(text: string): Float32Array {
    // Simple bag-of-words embedding for fallback
    const dim = 384;
    const vec = new Float32Array(dim);
    const words = text.toLowerCase().split(/\W+/).filter(Boolean);
    for (const word of words) {
      let hash = 0;
      for (let i = 0; i < word.length; i++) {
        hash = ((hash << 5) - hash + word.charCodeAt(i)) | 0;
      }
      const idx = Math.abs(hash) % dim;
      vec[idx] += 1;
    }
    // Normalize
    const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0));
    if (norm > 0) {
      for (let i = 0; i < dim; i++) vec[i] /= norm;
    }
    return vec;
  }
}

