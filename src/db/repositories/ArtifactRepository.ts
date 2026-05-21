
import { SQLiteDatabase } from '../sqlite';

export interface Artifact {
  id: string;
  session_id: string;
  type: string;
  filename: string;
  filepath?: string;
  content?: string;
  mime_type?: string;
  size?: number;
  created_at: number;
}

export class ArtifactRepository {
  private db: SQLiteDatabase;

  constructor(db: SQLiteDatabase) {
    this.db = db;
  }

  create(artifact: Artifact): Artifact {
    const stmt = (this.db as any).db.prepare(
      'INSERT INTO artifacts (id, session_id, type, filename, filepath, content, mime_type, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    stmt.run(artifact.id, artifact.session_id, artifact.type, artifact.filename, artifact.filepath || null, artifact.content || null, artifact.mime_type || null, artifact.size || null, artifact.created_at);
    return artifact;
  }

  findById(id: string): Artifact | undefined {
    const stmt = (this.db as any).db.prepare('SELECT * FROM artifacts WHERE id = ?');
    return stmt.get(id) as Artifact | undefined;
  }

  findBySession(sessionId: string): Artifact[] {
    const stmt = (this.db as any).db.prepare('SELECT * FROM artifacts WHERE session_id = ? ORDER BY created_at DESC');
    return stmt.all(sessionId) as Artifact[];
  }

  delete(id: string): void {
    const stmt = (this.db as any).db.prepare('DELETE FROM artifacts WHERE id = ?');
    stmt.run(id);
  }

  deleteBySession(sessionId: string): void {
    const stmt = (this.db as any).db.prepare('DELETE FROM artifacts WHERE session_id = ?');
    stmt.run(sessionId);
  }
}

