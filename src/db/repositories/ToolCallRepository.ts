import { database } from '../sqlite';

function generateId(): string {
  return Math.random().toString(36).substring(2, 15) + Date.now().toString(36);
}

function isPromiseLike(value: unknown): value is Promise<unknown> {
  return !!value && typeof (value as { then?: unknown }).then === 'function';
}

function parseRecord(value: unknown): Record<string, any> | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function mapToolCallRow(row: any): ToolCall {
  return {
    ...row,
    input: parseRecord(row.input) || {},
    output: parseRecord(row.output),
  };
}

export interface ToolCall {
  id: string;
  session_id: string;
  message_id: string;
  tool_name: string;
  input: Record<string, any>;
  output?: Record<string, any>;
  status: 'pending' | 'running' | 'completed' | 'failed';
  duration_ms?: number;
  created_at: number;
  error?: string;
}

export interface CreateToolCallData {
  session_id: string;
  message_id: string;
  tool_name: string;
  input: Record<string, any>;
  status?: ToolCall['status'];
}

export class ToolCallRepository {
  create(data: CreateToolCallData): ToolCall {
    const id = generateId();
    const now = Date.now();
    const stmt = database.prepare(`
      INSERT INTO tool_calls (id, session_id, message_id, tool_name, input, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      id,
      data.session_id,
      data.message_id,
      data.tool_name,
      JSON.stringify(data.input),
      data.status || 'pending',
      now
    );
    return {
      id,
      session_id: data.session_id,
      message_id: data.message_id,
      tool_name: data.tool_name,
      input: data.input,
      status: data.status || 'pending',
      created_at: now,
    };
  }

  findById(id: string): ToolCall | null {
    const stmt = database.prepare('SELECT * FROM tool_calls WHERE id = ?');
    const row = stmt.get(id) as any;
    if (!row || isPromiseLike(row)) return null;
    return mapToolCallRow(row);
  }

  findBySession(sessionId: string): ToolCall[] {
    const stmt = database.prepare(`
      SELECT * FROM tool_calls WHERE session_id = ? ORDER BY created_at DESC
    `);
    const rows = stmt.all(sessionId) as unknown as any[];
    if (!Array.isArray(rows)) return [];
    return rows.map(mapToolCallRow);
  }

  findByMessage(messageId: string): ToolCall[] {
    const stmt = database.prepare(`
      SELECT * FROM tool_calls WHERE message_id = ? ORDER BY created_at DESC
    `);
    const rows = stmt.all(messageId) as unknown as any[];
    if (!Array.isArray(rows)) return [];
    return rows.map(mapToolCallRow);
  }

  update(id: string, data: Partial<Pick<ToolCall, 'output' | 'status' | 'duration_ms' | 'error'>>): void {
    const updates: string[] = [];
    const values: any[] = [];

    if (data.output !== undefined) { updates.push('output = ?'); values.push(JSON.stringify(data.output)); }
    if (data.status !== undefined) { updates.push('status = ?'); values.push(data.status); }
    if (data.duration_ms !== undefined) { updates.push('duration_ms = ?'); values.push(data.duration_ms); }
    if (data.error !== undefined) { updates.push('error = ?'); values.push(data.error); }
    if (updates.length === 0) return;

    values.push(id);
    const stmt = database.prepare(`UPDATE tool_calls SET ${updates.join(', ')} WHERE id = ?`);
    stmt.run(...values);
  }

  deleteById(id: string): void {
    const stmt = database.prepare('DELETE FROM tool_calls WHERE id = ?');
    stmt.run(id);
  }

  deleteBySession(sessionId: string): void {
    const stmt = database.prepare('DELETE FROM tool_calls WHERE session_id = ?');
    stmt.run(sessionId);
  }

  countByStatus(sessionId: string): Record<ToolCall['status'], number> {
    const stmt = database.prepare(`
      SELECT status, COUNT(*) as count FROM tool_calls WHERE session_id = ? GROUP BY status
    `);
    const rows = stmt.all(sessionId) as unknown as any[];
    if (!Array.isArray(rows)) return { pending: 0, running: 0, completed: 0, failed: 0 };
    const result: Record<string, number> = { pending: 0, running: 0, completed: 0, failed: 0 };
    for (const row of rows) { result[row.status] = row.count; }
    return result as Record<ToolCall['status'], number>;
  }
}

export const toolCallRepository = new ToolCallRepository();
