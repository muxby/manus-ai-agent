import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('local session deletion', () => {
  it.each(['running-session', 'running-task', 'paused-task', 'queued-task'])(
    'cannot delete chat or index records while the selected session has a %s',
    async (busy) => {
      const storage = new Map<string,string>();
      vi.stubGlobal('localStorage',{
        getItem:(key:string)=>storage.get(key) ?? null,
        setItem:(key:string,value:string)=>storage.set(key,value),
        removeItem:(key:string)=>storage.delete(key),
      });
      const {useAgentStore:agents} = await import('../../src/store/useAgentStore');
      const {useTaskQueueStore:queue} = await import('../../src/store/useTaskQueueStore');
      const {useTranscriptStore:transcripts} = await import('../../src/store/useTranscriptStore');
      const {useWorkspaceIndexStore:index} = await import('../../src/store/useWorkspaceIndexStore');
      const id = 'selected';
      agents.getState().addSession({id,title:'Synthetic chat',status:busy==='running-session'?'running':'idle',timestamp:1});
      transcripts.getState().addMessage(id,{id:'sample',role:'user',content:'fixture',timestamp:1});
      index.getState().upsertDocument({id:`session:${id}`,source:'session',title:'Synthetic index',content:'fixture',sessionId:id});
      if (busy !== 'running-session') {
        const task = queue.getState().enqueueTask({sessionId:id,title:'Fixture task',payload:'sample'});
        if (busy==='running-task') queue.getState().startTask(task);
        if (busy==='paused-task') queue.getState().pauseTask(task);
      }
      const before = [...storage];
      expect(agents.getState().deleteSession(id)).toBe('busy');
      expect([...storage]).toEqual(before);
      expect(transcripts.getState().messagesBySession[id]).toHaveLength(1);
      expect(index.getState().documents.map(doc => doc.id)).toEqual([`session:${id}`]);
    },
  );
});
