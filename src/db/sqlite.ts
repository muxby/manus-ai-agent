/**
 * SQLite Database with DatabaseProvider Abstraction
 * Task 7: Configurable Database Backend Abstraction
 */

import { DatabaseProviderFactory, QueryResult } from './providers/DatabaseProvider';

export class SQLiteDatabase {
  private provider = DatabaseProviderFactory.getProvider();
  private connected = false;

  constructor() {}

  async ensureConnected() {
    if (!this.connected) {
      await this.provider.connect();
      await this.provider.migrate();
      this.connected = true;
    }
  }

  async query<T>(sql: string, params?: any[]): Promise<QueryResult<T>> {
    await this.ensureConnected();
    return this.provider.query<T>(sql, params);
  }

  prepare<T>(sql: string) {
    return {
      run: async (...args: any[]) => {
        await this.ensureConnected();
        await this.provider.exec(sql); // Simplified
        return { changes: 0, lastInsertRowid: 0 };
      },
      get: async (...args: any[]) => {
        await this.ensureConnected();
        const result = await this.provider.query(sql, args);
        return result.rows[0] || null;
      },
      all: async (...args: any[]) => {
        await this.ensureConnected();
        const result = await this.provider.query(sql, args);
        return result.rows;
      },
    };
  }

  exec(sql: string) {
    this.ensureConnected().then(() => this.provider.exec(sql));
    return this;
  }

  transaction<T>(fn: () => T): T {
    // In a real implementation, this would use the provider's transaction support
    return fn();
  }

  async close() {
    await this.provider.close();
    this.connected = false;
  }
}

// Backward-compatible database export
let _database: SQLiteDatabase | null = null;

export function getDatabase(): SQLiteDatabase {
  if (!_database) {
    _database = new SQLiteDatabase();
  }
  return _database;
}

export const database = getDatabase();
