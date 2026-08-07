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

function mapMessageRow(row: any): Message {
  return { ...row, metadata: parseMetadata(row.metadata) };
}

export interface Message {
  id: string;
  session_id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  created_at: number;
  metadata: Record<string, any>;
}

export interface CreateMessageData {
  session_id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  metadata?: Record<string, any>;
}

export class MessageRepository {
  create(data: CreateMessageData): Message {
    const id = generateId();
    const now = Date.now();
    const stmt = database.prepare(`
      INSERT INTO messages (id, session_id, role, content, created_at, metadata)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      id,
      data.session_id,
      data.role,
      data.content,
      now,
      JSON.stringify(data.metadata || {})
    );
    return { id, session_id: data.session_id, role: data.role, content: data.content, created_at: now, metadata: data.metadata || {} };
  }

  findById(id: string): Message | null {
    const stmt = database.prepare(`SELECT * FROM messages WHERE id = ?`);
    const row = stmt.get(id) as any;
    if (!row || isPromiseLike(row)) return null;
    return mapMessageRow(row);
  }

  findBySession(sessionId: string, limit = 100, offset = 0): Message[] {
    const stmt = database.prepare(`
      SELECT * FROM messages
      WHERE session_id = ?
      ORDER BY created_at ASC
      LIMIT ? OFFSET ?
    `);
    const rows = stmt.all(sessionId, limit, offset) as unknown as any[];
    if (!Array.isArray(rows)) return [];
    return rows.map(mapMessageRow);
  }

  findRecentBySession(sessionId: string, count = 20): Message[] {
    const stmt = database.prepare(`
      SELECT * FROM messages
      WHERE session_id = ?
      ORDER BY created_at DESC
      LIMIT ?
    `);
    const rows = stmt.all(sessionId, count) as unknown as any[];
    if (!Array.isArray(rows)) return [];
    return rows.map(mapMessageRow).reverse();
  }

  update(id: string, data: Partial<Pick<Message, 'content' | 'metadata'>>): void {
    const updates: string[] = [];
    const values: any[] = [];

    if (data.content !== undefined) {
      updates.push('content = ?');
      values.push(data.content);
    }
    if (data.metadata !== undefined) {
      updates.push('metadata = ?');
      values.push(JSON.stringify(data.metadata));
    }
    if (updates.length === 0) return;

    values.push(id);
    const stmt = database.prepare(`
      UPDATE messages SET ${updates.join(', ')} WHERE id = ?
    `);
    stmt.run(...values);
  }

  deleteById(id: string): void {
    const stmt = database.prepare('DELETE FROM messages WHERE id = ?');
    stmt.run(id);
  }

  deleteBySession(sessionId: string): void {
    const stmt = database.prepare('DELETE FROM messages WHERE session_id = ?');
    stmt.run(sessionId);
  }

  countBySession(sessionId: string): number {
    const stmt = database.prepare(`
      SELECT COUNT(*) as count FROM messages WHERE session_id = ?
    `);
    const result = stmt.get(sessionId) as any;
    return result?.count || 0;
  }

  countTotal(): number {
    const stmt = database.prepare(`SELECT COUNT(*) as count FROM messages`);
    const result = stmt.get() as any;
    return result?.count || 0;
  }

  searchByContent(query: string): Message[] {
    const stmt = database.prepare(`
      SELECT * FROM messages
      WHERE content LIKE ?
      ORDER BY created_at DESC
      LIMIT 100
    `);
    const rows = stmt.all(`%${query}%`) as unknown as any[];
    if (!Array.isArray(rows)) return [];
    return rows.map(mapMessageRow);
  }
}

export const messageRepository = new MessageRepository();
