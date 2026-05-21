/**
 * DatabaseProvider - Configurable Database & Storage Backend Abstraction
 * Task 7: Configurable Database & Storage Backend Abstraction
 */

import { configManager } from '../../config/ConfigManager';
import { DatabaseProviderConfig } from '../../config/types';

export interface QueryResult<T = any> {
  rows: T[];
  rowCount: number;
}

export interface DatabaseProvider {
  connect(): Promise<void>;
  query<T = any>(sql: string, params?: any[]): Promise<QueryResult<T>>;
  exec(sql: string): Promise<void>;
  migrate(): Promise<void>;
  close(): Promise<void>;
  transaction<T>(fn: () => T): Promise<T>;
}

class SQLiteProvider implements DatabaseProvider {
  private db: any = null;
  private config: DatabaseProviderConfig;

  constructor(config: DatabaseProviderConfig) {
    this.config = config;
  }

  async connect(): Promise<void> {
    try {
      const Database = (await import('better-sqlite3' as any)).default;
      this.db = new Database(this.config.path || './data/agent.db');
      this.db.pragma('journal_mode = WAL');
    } catch (e) {
      console.warn('better-sqlite3 not available, using stub:', e);
      this.db = null;
    }
  }

  async query<T = any>(sql: string, params?: any[]): Promise<QueryResult<T>> {
    if (!this.db) return { rows: [], rowCount: 0 };
    try {
      const stmt = this.db.prepare(sql);
      const rows = stmt.all(...(params || [])) as T[];
      return { rows, rowCount: rows.length };
    } catch {
      return { rows: [], rowCount: 0 };
    }
  }

  async exec(sql: string): Promise<void> {
    if (!this.db) return;
    this.db.exec(sql);
  }

  async migrate(): Promise<void> {
    const prefix = this.getPrefix();
    const migrations = [
      `CREATE TABLE IF NOT EXISTS ${prefix}sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        model_id TEXT,
        total_tokens INTEGER DEFAULT 0,
        metadata TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS ${prefix}messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        metadata TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS ${prefix}tool_calls (
        id TEXT PRIMARY KEY,
        session_id TEXT,
        message_id TEXT,
        tool_name TEXT,
        input TEXT,
        output TEXT,
        status TEXT,
        started_at INTEGER,
        completed_at INTEGER,
        duration_ms INTEGER,
        artifact_ids TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS ${prefix}artifacts (
        id TEXT PRIMARY KEY,
        session_id TEXT,
        type TEXT,
        filename TEXT,
        filepath TEXT,
        size_bytes INTEGER,
        mime_type TEXT,
        created_at INTEGER,
        metadata TEXT
      )`,
    ];
    for (const sql of migrations) {
      await this.exec(sql);
    }
  }

  async close(): Promise<void> {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  async transaction<T>(fn: () => T): Promise<T> {
    if (!this.db) return fn();
    return this.db.transaction(fn)();
  }

  private getPrefix(): string {
    return configManager.getSection('database').tablePrefix || '';
  }
}

class InMemoryProvider implements DatabaseProvider {
  private tables: Map<string, any[]> = new Map();

  async connect(): Promise<void> {}

  async query<T = any>(sql: string, params?: any[]): Promise<QueryResult<T>> {
    return { rows: [], rowCount: 0 };
  }

  async exec(sql: string): Promise<void> {}

  async migrate(): Promise<void> {}

  async close(): Promise<void> {
    this.tables.clear();
  }

  async transaction<T>(fn: () => T): Promise<T> {
    return fn();
  }
}

export class DatabaseProviderFactory {
  private static instance: DatabaseProvider;

  static getProvider(): DatabaseProvider {
    if (!DatabaseProviderFactory.instance) {
      const config = configManager.getSection('database').provider;
      switch (config.type) {
        case 'sqlite':
          DatabaseProviderFactory.instance = new SQLiteProvider(config);
          break;
        case 'memory':
        default:
          DatabaseProviderFactory.instance = new InMemoryProvider();
          break;
      }
    }
    return DatabaseProviderFactory.instance;
  }

  static reset(): void {
    DatabaseProviderFactory.instance = undefined as any;
  }
}
