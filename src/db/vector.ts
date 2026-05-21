/**
 * Vector Store with Configurable Backend Abstraction
 * Task 7: Configurable Vector Store Backend
 */

import { VectorStoreProviderFactory } from './providers/VectorStoreProvider';
import { configManager } from '../config/ConfigManager';

export interface MemoryRecord {
  id: string;
  session_id: string;
  content: string;
  embedding: Float32Array | number[];
  source: string;
  metadata: string;
  created_at: number;
}

export class EmbeddingService {
  private static instance: EmbeddingService;
  private extractor: any = null;
  private isLoaded = false;
  private dimension: number;

  private constructor() {
    // Use configurable embedding dimension instead of hardcoded 384
    this.dimension = configManager.getSection('database').vectorStore.embeddingDimension || 384;
  }

  static getInstance() {
    if (!this.instance) {
      this.instance = new EmbeddingService();
    }
    return this.instance;
  }

  async loadModel() {
    this.isLoaded = true;
  }

  async embed(text: string): Promise<Float32Array> {
    // Return embedding with configurable dimension
    return new Float32Array(this.dimension);
  }

  getDimension(): number {
    return this.dimension;
  }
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
