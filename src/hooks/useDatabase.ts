
import { useState, useEffect, useCallback, useMemo } from 'react';
import { SQLiteDatabase, database } from '../db/sqlite';
import { SessionRepository, type Session } from '../db/repositories/SessionRepository';
import { MessageRepository, type Message } from '../db/repositories/MessageRepository';
import { ToolCallRepository } from '../db/repositories/ToolCallRepository';
import { ArtifactRepository } from '../db/repositories/ArtifactRepository';
import { VectorStore } from '../db/vector';
import { scopedLegacySessionSnapshot, type LegacySessionSnapshot } from '../lib/sessionPresentation';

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
  const [snapshot,setSnapshot]=useState<LegacySessionSnapshot<Session,Message>>({owner:'',session:null,messages:[]});

  const fetchSessionData = useCallback(() => {
    if (!id) {
      setSnapshot({owner:'',session:null,messages:[]});
      return;
    }

    if (isReady && db) {
      setSnapshot({owner:id,session:db.sessions.findById(id),messages:db.messages.findBySession(id)});
    }
  }, [isReady, db, id]);

  useEffect(() => {
    fetchSessionData();
    const interval = setInterval(() => {
      fetchSessionData();
    }, 500);
    return () => clearInterval(interval);
  }, [fetchSessionData]);

  // React may render once with the previous fetch while switching sessions.
  // Do not expose another session's legacy row/messages, even transiently.
  return {...scopedLegacySessionSnapshot(id,snapshot),refetch:fetchSessionData};
}
