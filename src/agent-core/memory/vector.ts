import { VectorStore, type MemoryRecord } from '../../db/vector';
import { forgetSessionDigest } from './digestEnrollment';

/**
 * Legacy Agent-injection ABI. Its old retrieve(query), storeMemory(task+answer)
 * operands carry no exact recipient, verified transcript pair, live enrollment
 * or source class. There is no safe backward-compatible inference of any of
 * those identities. Never inject these legacy records into a system prompt
 * or save raw tasks/answers. The actual replacement is sessionHistory's
 * opt-in, recipient-bound, role-preserving digest at the composer boundary.
 * Keep deletion for users cleaning up records from pre-digest versions.
 */
export class VectorMemory {
  constructor(private readonly legacyStore?:VectorStore) {}
  async init():Promise<void> { /* Unqualified inference must not even open a database. */ }
  async retrieve(_query:string,_topK=5):Promise<MemoryRecord[]> {return [];}
  async storeMemory(_content:string,_metadata:Record<string,unknown>={}):Promise<never> {
    throw Error('Unscoped automatic memory writes are disabled. Enable session recall in Memory & Storage.');
  }
  async deleteBySession(sessionId:string):Promise<void>{
    if(!/^[A-Za-z0-9:_-]{1,128}$/.test(sessionId))throw Error('Invalid session identifier.');
    forgetSessionDigest(sessionId);
    await (this.legacyStore??new VectorStore()).deleteBySession(sessionId);
  }
}
