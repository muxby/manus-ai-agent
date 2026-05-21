
import { useState, useEffect, useCallback, useMemo } from 'react';
import { SQLiteDatabase, database } from '../db/sqlite';
import { SessionRepository } from '../db/repositories/SessionRepository';
import { MessageRepository } from '../db/repositories/MessageRepository';
import { ToolCallRepository } from '../db/repositories/ToolCallRepository';
import { ArtifactRepository } from '../db/repositories/ArtifactRepository';
import { VectorStore } from '../db/vector';
import type { Session } from '../db/schema';

let vectorInstance: VectorStore | null = null;
let initPromise: Promise<void> | null = null;

async function initDB() {
  if (!vectorInstance) {
    vectorInstance = new VectorStore();
    await vectorInstance.open();
  }
}

export function useDatabase() {
  const [isReady, setIsReady] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!initPromise) {
      initPromise = initDB().catch((e) => setError(e.message));
    }
  }, []);

  const repos = useMemo(() => {
    return {
      sessions: new SessionRepository(),
      messages: new MessageRepository(),
      toolCalls: new ToolCallRepository(),
      artifacts: new ArtifactRepository(database),
      vector: vectorInstance!
    };
  }, []);

  return { isReady, error, db: repos };
}

export function useSession(id: string) {
  const { isReady, db } = useDatabase();
  const [session, setSession] = useState<Session | null>(null);
  const [messages, setMessages] = useState<any[]>([]);

  const fetchSessionData = useCallback(() => {
    if (!id) {
      setSession(null);
      setMessages([]);
      return;
    }

    if (isReady && db) {
      const sess = db.sessions.findById(id);
      setSession(sess as any);

      const msgs = db.messages.findBySession(id);
      setMessages(msgs as any);
    }
  }, [isReady, db, id]);

  useEffect(() => {
    fetchSessionData();
    const interval = setInterval(() => {
      fetchSessionData();
    }, 500);
    return () => clearInterval(interval);
  }, [fetchSessionData]);

  return { session, messages, refetch: fetchSessionData };
}
