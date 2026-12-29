import { describe, expect, it } from 'vitest';
import { collectSessionContext, collectSessionHistory, conversationScope, decodeQueuedRun, encodeQueuedRun } from '../../src/agent-core/sessionHistory';
import type { ModelConfig } from '../../src/agent-core/types';
import { normalizeAgentEvent, type TranscriptMessage } from '../../src/store/useTranscriptStore';

const local = {
  provider: 'ollama', model: 'qwen', baseUrl: 'http://127.0.0.1:11434/', maxTokens: 64, temperature: 0,
} satisfies ModelConfig;
const scope = conversationScope([local])!;
const message = (
  role: TranscriptMessage['role'], content: string, taskId?: string, conversationScope?: string,
): TranscriptMessage => ({
  id: content, role, content, taskId, conversationScope, timestamp: 1,
  source: role === 'assistant' ? 'agent' : role === 'user' ? 'composer' : 'diagnostic',
});

describe('same-session model history', () => {
  it('pairs by task identity even when a later objective was submitted before the answer', () => {
    const transcript = {
      s1: [
        message('user', 'first question', '1'), message('user', 'pending question', 'pending'),
        message('user', 'next question', '2'), message('user', 'future question', '3'),
        message('system', 'approval was denied, do not replay', 'pending'),
        message('assistant', 'first answer', '1', scope),
        message('assistant', 'future answer', '3', scope),
      ],
      s2: [
        message('user', 'same task ID, different session', '1'),
        message('assistant', 'unrelated private text', '1', scope),
      ],
    };
    expect(collectSessionHistory(transcript, 's1', '2', scope)).toEqual([
      { role: 'user', content: 'first question' },
      { role: 'assistant', content: 'first answer' },
    ]);
    expect(collectSessionHistory(transcript, 's2', '2', scope)).toEqual([]);
  });

  it('withholds incomplete, legacy, and tool-derived turns and history for another provider endpoint', () => {
    const transcript = {
      s: [
        message('user', 'legacy question'), message('assistant', 'legacy answer'),
        message('user', 'use a tool', 'tool'), message('assistant', 'private tool output', 'tool'),
        message('user', 'discuss privately', 't'), message('assistant', 'private local answer', 't', scope),
        message('user', 'blocked task', 'blocked'), message('system', 'tool denied', 'blocked'),
        message('user', 'follow up', 'next'),
      ],
    };
    expect(collectSessionHistory(transcript, 's', 'next', scope)).toEqual([
      { role: 'user', content: 'discuss privately' }, { role: 'assistant', content: 'private local answer' },
    ]);
    expect(collectSessionHistory(transcript, 's', 'next', undefined)).toEqual([]);
    expect(collectSessionHistory(transcript, 's', 'next', conversationScope([{ ...local, baseUrl: 'http://127.0.0.1:2773' }]))).toEqual([]);
    expect(conversationScope([local, { ...local, provider: 'openai' }])).toBeUndefined();
    expect(conversationScope([{ ...local, baseUrl: 'https://test.invalid/?key=never-store-it' }])).toBeUndefined();
    expect(conversationScope([{ ...local, baseUrl: 'http://127.0.0.1:11434' }])).toBe(scope);
  });

  it('does not replay earlier text to a different model at the very same configured endpoint',()=>{
    const different=conversationScope([{...local,model:'different:1b'}])!;
    const legacy=JSON.stringify([local.provider,'http://127.0.0.1:11434','']);
    expect(different).not.toBe(scope);
    expect(conversationScope([{...local,model:'QWEN'}])).not.toBe(scope);
    expect(conversationScope([{...local,model:''}])).toBeUndefined();
    expect(conversationScope([{...local,model:'qwen\nother'}])).toBeUndefined();
    const transcript={s:[
      message('user','legacy question','old'),message('assistant','legacy answer','old',legacy),
      message('user','A question','a'),message('assistant','A answer','a',scope),
      message('user','B question','b'),message('assistant','B answer','b',different),
      message('user','follow up','next'),
    ]};
    const a=collectSessionContext(transcript,'s','next',scope);
    expect(a.messages).toEqual([{role:'user',content:'A question'},{role:'assistant',content:'A answer'}]);
    expect(a.notice).toContain('older chat has no recorded exact model identity');
    expect(a.notice).toContain('the configured provider, model, or endpoint differs');
    const b=collectSessionContext(transcript,'s','next',different);
    expect(b.messages).toEqual([{role:'user',content:'B question'},{role:'assistant',content:'B answer'}]);
    expect(b.notice).toContain('were not sent with this task');
    expect(collectSessionHistory(transcript,'s','next',legacy)).toEqual([]);
    expect(collectSessionContext(transcript,'s','next',undefined).notice).toContain('this task does not have one exact configured recipient');
    // Historical visible records keep their exact old scope and contents.
    expect(transcript.s[1]).toMatchObject({content:'legacy answer',conversationScope:legacy});
  });

  it('does not classify private file/note or tool-derived results as omitted model context',()=>{
    const transcript={s:[
      {...message('user','file question','file'),privateFileTask:true as const},
      {...message('assistant','file answer','file',scope),privateFileTask:true as const},
      {...message('user','note question','note'),privateNoteTask:true as const},
      {...message('assistant','note answer','note',scope),privateNoteTask:true as const},
      message('user','tool question','tool'),message('assistant','tool answer','tool'),
      message('user','ordinary question','ordinary'),message('assistant','ordinary answer','ordinary',scope),
      message('user','next','next'),
    ]};
    const result=collectSessionContext(transcript,'s','next',scope);
    expect(result).toEqual({messages:[{role:'user',content:'ordinary question'},{role:'assistant',content:'ordinary answer'}]});
    const wrongModel=collectSessionContext(transcript,'s','next',conversationScope([{...local,model:'other'}]));
    expect(wrongModel.messages).toEqual([]);
    expect(wrongModel.notice).toContain('provider, model, or endpoint differs');
    expect(wrongModel.notice).not.toMatch(/file answer|note answer|tool answer|ordinary answer/);
  });

  it('keeps the fixed app-owned history notice distinct from ordinary status in the run timeline',()=>{
    const ordinary=normalizeAgentEvent({type:'status_change',status:'thinking',timestamp:10},'s');
    const noticed=normalizeAgentEvent({type:'status_change',status:'thinking',timestamp:10,
      historyContextNotice:true,message:'Earlier chat context was limited.'},'s');
    expect(noticed.id).not.toBe(ordinary.id);
    expect(noticed).toMatchObject({label:'History context',detail:'Earlier chat context was limited.'});
  });

  it('caps the count and UTF-8 byte size without leaving broken characters', () => {
    const turns = Array.from({ length: 9 }, (_, i) => [
      message('user', 'short question ' + i, String(i)), message('assistant', 'short answer ' + i, String(i), scope),
    ]).flat();
    const current = message('user', 'current', 'current');
    let result = collectSessionHistory({ s: [...turns, current] }, 's', 'current', scope);
    expect(result).toHaveLength(8);
    expect(result[0].content).toBe('short question 5');
    const huge = '🟣'.repeat(5000);
    const expanded = turns.map(entry => ({ ...entry, content: huge }));
    result = collectSessionHistory({ s: [...expanded, current] }, 's', 'current', scope);
    expect(result).toHaveLength(4);
    expect(new TextEncoder().encode(result.map(entry => entry.content).join('')).length).toBeLessThanOrEqual(3072);
    expect(result.every(entry => !entry.content.includes('\uFFFD') && entry.content.endsWith('shortened]'))).toBe(true);
  });

  it('preserves the exact inner composer control payload and rejects malformed envelopes', () => {
    const candidate = 'Manus composer payload: text-only/v1\n{"objective":"No tools."}';
    expect(decodeQueuedRun(encodeQueuedRun('queue-1', candidate))).toEqual({taskId:'queue-1',text:candidate});
    expect(decodeQueuedRun('legacy request')).toBeUndefined();
    expect(() => decodeQueuedRun('Manus composer payload: queued/v1\nmalformed')).toThrow();
  });
});

it('binds the optional one-task inbound choice without changing legacy envelopes and rejects malformed isolation',()=>{
  const payload='Synthetic text objective.';
  expect(encodeQueuedRun('queue-1',payload)).toBe('Manus composer payload: queued/v1\n'+JSON.stringify({taskId:'queue-1',text:payload}));
  expect(decodeQueuedRun(encodeQueuedRun('queue-1',payload,true))).toEqual({taskId:'queue-1',text:payload,historyIsolated:true});
  for(const value of [false,null,'true',0,1,{},[]]){
    expect(()=>decodeQueuedRun('Manus composer payload: queued/v1\n'+JSON.stringify({taskId:'queue-1',text:payload,historyIsolated:value}))).toThrow();
    expect(()=>encodeQueuedRun('queue-1',payload,value as unknown as true)).toThrow();
  }
});
