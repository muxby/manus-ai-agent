import { database } from '../sqlite';

function generateId(): string {
  return Math.random().toString(36).substring(2, 15) + Date.now().toString(36);
}

function isPromiseLike(value: unknown): value is Promise<unknown> {
  return !!value && typeof (value as { then?: unknown }).then === 'function';
}

function parseMetadata(value: unknown): Record<string, any> {
  if (typeof value !== 'string' || !value.trim()) return {};
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

function mapSessionRow(row: any): Session {
  return { ...row, metadata: parseMetadata(row.metadata) };
}

export interface Session {
  id: string;
  title: string;
  status: 'idle' | 'running' | 'error' | 'completed';
  created_at: number;
  updated_at: number;
  model_id?: string;
  total_tokens?: number;
  metadata: Record<string, any>;
  parent_id?: string;
}

export interface CreateSessionData {
  title: string;
  status?: Session['status'];
  model_id?: string;
  parent_id?: string;
  metadata?: Record<string, any>;
}

export class SessionRepository {
  create(data: CreateSessionData): Session {
    const id = generateId();
    const now = Date.now();
    const stmt = database.prepare(`
      INSERT INTO sessions (id, title, status, created_at, updated_at, model_id, total_tokens, metadata, parent_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      id,
      data.title || 'New Session',
      data.status || 'idle',
      now,
      now,
      data.model_id || null,
      0,
      JSON.stringify(data.metadata || {}),
      data.parent_id || null
    );
    return {
      id,
      title: data.title || 'New Session',
      status: data.status || 'idle',
      created_at: now,
      updated_at: now,
      model_id: data.model_id,
      total_tokens: 0,
      metadata: data.metadata || {},
      parent_id: data.parent_id,
    };
  }

  findById(id: string): Session | null {
    const stmt = database.prepare('SELECT * FROM sessions WHERE id = ?');
    const row = stmt.get(id) as any;
    if (!row || isPromiseLike(row)) return null;
    return mapSessionRow(row);
  }

  findAll(limit = 100, offset = 0): Session[] {
    const stmt = database.prepare(`
      SELECT * FROM sessions
      ORDER BY updated_at DESC
      LIMIT ? OFFSET ?
    `);
    const rows = stmt.all(limit, offset) as unknown as any[];
    if (!Array.isArray(rows)) return [];
    return rows.map(mapSessionRow);
  }

  findActive(limit = 50): Session[] {
    const stmt = database.prepare(`
      SELECT * FROM sessions
      WHERE status IN ('idle', 'running')
      ORDER BY updated_at DESC
      LIMIT ?
    `);
    const rows = stmt.all(limit) as unknown as any[];
    if (!Array.isArray(rows)) return [];
    return rows.map(mapSessionRow);
  }

  update(id: string, data: Partial<Pick<Session, 'title' | 'status' | 'model_id' | 'total_tokens' | 'metadata'>>): void {
    const updates: string[] = [];
    const values: any[] = [];

    if (data.title !== undefined) { updates.push('title = ?'); values.push(data.title); }
    if (data.status !== undefined) { updates.push('status = ?'); values.push(data.status); }
    if (data.model_id !== undefined) { updates.push('model_id = ?'); values.push(data.model_id); }
    if (data.total_tokens !== undefined) { updates.push('total_tokens = ?'); values.push(data.total_tokens); }
    if (data.metadata !== undefined) { updates.push('metadata = ?'); values.push(JSON.stringify(data.metadata)); }
    if (updates.length === 0) return;

    updates.push('updated_at = ?');
    values.push(Date.now());
    values.push(id);

    const stmt = database.prepare(`UPDATE sessions SET ${updates.join(', ')} WHERE id = ?`);
    stmt.run(...values);
  }

  deleteById(id: string): void {
    const stmt = database.prepare('DELETE FROM sessions WHERE id = ?');
    stmt.run(id);
  }

  updateTimestamp(id: string): void {
    const stmt = database.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?');
    stmt.run(Date.now(), id);
  }

  countTotal(): number {
    const stmt = database.prepare('SELECT COUNT(*) as count FROM sessions');
    const result = stmt.get() as any;
    return result?.count || 0;
  }

  searchByTitle(query: string): Session[] {
    const stmt = database.prepare(`
      SELECT * FROM sessions WHERE title LIKE ? ORDER BY updated_at DESC LIMIT 50
    `);
    const rows = stmt.all(`%${query}%`) as unknown as any[];
    if (!Array.isArray(rows)) return [];
    return rows.map(mapSessionRow);
  }
}

export const sessionRepository = new SessionRepository();
