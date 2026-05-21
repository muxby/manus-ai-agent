import { database } from '../sqlite';

export interface Setting {
  key: string;
  value: string;
  updated_at: number;
}

export class SettingsRepository {
  get(key: string, defaultValue?: string): string | undefined {
    const stmt = database.prepare('SELECT value FROM settings WHERE key = ?');
    const row = stmt.get(key) as any;
    return row?.value ?? defaultValue;
  }

  set(key: string, value: string): void {
    const now = Date.now();
    const stmt = database.prepare(`
      INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);
    stmt.run(key, value, now);
  }

  getAll(): Record<string, string> {
    const stmt = database.prepare('SELECT key, value FROM settings');
    const rows = stmt.all() as unknown as any[];
    const result: Record<string, string> = {};
    for (const row of rows) { result[row.key] = row.value; }
    return result;
  }

  delete(key: string): void {
    const stmt = database.prepare('DELETE FROM settings WHERE key = ?');
    stmt.run(key);
  }
}

export const settingsRepository = new SettingsRepository();
