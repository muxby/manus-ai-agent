/**
 * VectorStoreProvider - Configurable Vector Store Backend Abstraction
 * Task 7: Configurable Vector Store Backend
 */

import { configManager } from '../../config/ConfigManager';
import { VectorStoreProviderConfig } from '../../config/types';

const recordKey=(value:unknown):value is string=>typeof value==='string' && /^[A-Za-z0-9:_-]{1,160}$/.test(value);

export interface VectorRecord {
  id: string;
  session_id: string;
  content: string;
  embedding: number[];
  source: string;
  metadata: string;
  created_at: number;
}

export interface VectorStoreProvider {
  open(): Promise<void>;
  upsert(records: VectorRecord[]): Promise<void>;
  search(embedding: number[], limit: number, filter?: string): Promise<VectorRecord[]>;
  deleteBySession(sessionId: string): Promise<void>;
  deleteById(id: string): Promise<void>;
  close(): Promise<void>;
}

class LanceDBProvider implements VectorStoreProvider {
  private config: VectorStoreProviderConfig;
  private db: any = null;
  private table: any = null;

  constructor(config: VectorStoreProviderConfig) {
    this.config = config;
  }

  async open(): Promise<void> {
    try {
      const lancedb = await import('@lancedb/lancedb' as any);
      this.db = await lancedb.connect(this.config.path || './data/vectors');
      const tables = await this.db.tableNames();
      const dim = this.config.embeddingDimension || 384;
      if (!tables.includes('memories')) {
        this.table = await this.db.createTable('memories', [
          { id: 'dummy', session_id: 'dummy', content: 'dummy', vector: new Array(dim).fill(0), source: 'dummy', metadata: '{}', created_at: Date.now() },
        ]);
        await this.table.delete("id = 'dummy'");
      } else {
        this.table = await this.db.openTable('memories');
      }
    } catch (e) {
      console.warn('LanceDB initialization failed:', e);
    }
  }

  async upsert(records: VectorRecord[]): Promise<void> {
    if (!this.table) return;
    const data = records.map((r) => ({
      ...r,
      vector: r.embedding,
    }));
    await this.table.add(data);
  }

  async search(embedding: number[], limit: number, filter?: string): Promise<VectorRecord[]> {
    if (!this.table || !recordKey(filter) || !Number.isSafeInteger(limit) || limit < 1) return [];
    // filter is the exact session identifier, never caller-authored SQL.
    const results = await this.table.vectorSearch(embedding).where(`session_id = '${filter}'`).limit(Math.min(limit,100)).toArray();
    return results.map((r: any) => ({
      id: r.id,
      session_id: r.session_id,
      content: r.content,
      embedding: r.vector,
      source: r.source,
      metadata: r.metadata,
      created_at: r.created_at,
    }));
  }

  async deleteBySession(sessionId: string): Promise<void> {
    if (!recordKey(sessionId)) throw Error('Invalid session identifier.');
    if (!this.table) throw Error('Vector store unavailable; deletion was not verified.');
    await this.table.delete(`session_id = '${sessionId}'`);
  }

  async deleteById(id: string): Promise<void> {
    if (!recordKey(id)) throw Error('Invalid record identifier.');
    if (!this.table) throw Error('Vector store unavailable; deletion was not verified.');
    await this.table.delete(`id = '${id}'`);
  }

  async close(): Promise<void> {
    this.table = null;
    this.db = null;
  }
}

class InMemoryVectorProvider implements VectorStoreProvider {
  private records: VectorRecord[] = [];

  async open(): Promise<void> {}

  async upsert(records: VectorRecord[]): Promise<void> {
    for (const record of records) {
      const idx = this.records.findIndex((r) => r.id === record.id);
      if (idx >= 0) {
        this.records[idx] = record;
      } else {
        this.records.push(record);
      }
    }
  }

  async search(embedding: number[], limit: number, filter?: string): Promise<VectorRecord[]> {
    if (!recordKey(filter) || !Number.isSafeInteger(limit) || limit<1) return [];
    const scored = this.records
      .filter(r=>r.session_id === filter && r.embedding.length===embedding.length)
      .map((r) => ({
        ...r,
        score: this.cosineSimilarity(embedding, r.embedding),
      }));
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }

  async deleteBySession(sessionId: string): Promise<void> {
    this.records = this.records.filter((r) => r.session_id !== sessionId);
  }

  async deleteById(id: string): Promise<void> {
    this.records = this.records.filter((r) => r.id !== id);
  }

  async close(): Promise<void> {
    this.records = [];
  }

  private cosineSimilarity(a: number[], b: number[]): number {
    let dot = 0;
    let na = 0;
    let nb = 0;
    for (let i = 0; i < a.length; i++) {
      dot += a[i] * b[i];
      na += a[i] * a[i];
      nb += b[i] * b[i];
    }
    return dot / (Math.sqrt(na) * Math.sqrt(nb) + 1e-10);
  }
}

export class VectorStoreProviderFactory {
  private static instance: VectorStoreProvider;

  static getProvider(): VectorStoreProvider {
    if (!VectorStoreProviderFactory.instance) {
      const config = configManager.getSection('database').vectorStore;
      switch (config.type) {
        case 'lancedb':
          VectorStoreProviderFactory.instance = new LanceDBProvider(config);
          break;
        case 'memory':
        default:
          VectorStoreProviderFactory.instance = new InMemoryVectorProvider();
          break;
      }
    }
    return VectorStoreProviderFactory.instance;
  }

  static reset(): void {
    VectorStoreProviderFactory.instance = undefined as any;
  }
}
