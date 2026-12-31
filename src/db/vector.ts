/**
 * Vector Store with Configurable Backend Abstraction
 * Task 7: Configurable Vector Store Backend
 */

import { VectorStoreProviderFactory } from './providers/VectorStoreProvider';
import { fitLocalLatentIndex, type LocalLatentIndex } from '../agent-core/memory/localLatentIndex';

export interface MemoryRecord {
  id: string;
  session_id: string;
  content: string;
  embedding: Float32Array | number[];
  source: string;
  metadata: string;
  created_at: number;
}

/** Stateless corpus encoder. An explicit fit returns a private basis for
 * exactly that caller; a singleton never retains a previous session's corpus.
 * This is local LSI, not a downloaded neural model or fixed-size hash vector. */
export class EmbeddingService {
  static getInstance():EmbeddingService {return new EmbeddingService();}
  async loadModel(corpus?:readonly string[]):Promise<LocalLatentIndex> {
    const fitted=corpus && fitLocalLatentIndex(corpus);
    if(!fitted)throw Error('An explicit bounded nonempty corpus is required for local semantic indexing.');
    return fitted;
  }
  async embed(text:string,fitted?:LocalLatentIndex):Promise<Float32Array> {
    if(!fitted)throw Error('A fitted local corpus is required; no implicit global embedding model exists.');
    return fitted.embed(text);
  }
  getDimension(fitted?:LocalLatentIndex):number {return fitted?.dimension ?? 0;}
}

export class VectorStore {
  private provider = VectorStoreProviderFactory.getProvider();
  private opened = false;

  constructor() {
    // Configurable path is now handled by VectorStoreProviderFactory
  }

  async open() {
    if (!this.opened) {
      await this.provider.open();
      this.opened = true;
    }
  }

  async upsert(records: MemoryRecord[]) {
    await this.open();
    await this.provider.upsert(records.map((r) => ({
      id: r.id,
      session_id: r.session_id,
      content: r.content,
      embedding: r.embedding instanceof Float32Array ? Array.from(r.embedding) : r.embedding,
      source: r.source,
      metadata: r.metadata,
      created_at: r.created_at,
    })));
  }

  async search(embedding: Float32Array, limit: number, filter?: string) {
    await this.open();
    return this.provider.search(Array.from(embedding), limit, filter);
  }

  async deleteBySession(sessionId: string) {
    await this.open();
    await this.provider.deleteBySession(sessionId);
  }

  async deleteById(id: string) {
    await this.open();
    await this.provider.deleteById(id);
  }

  async close() {
    await this.provider.close();
    this.opened = false;
  }
}
