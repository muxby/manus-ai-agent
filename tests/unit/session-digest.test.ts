import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { collectSessionContext, conversationScope } from '../../src/agent-core/sessionHistory';
import { localLatentRanks } from '../../src/agent-core/memory/localLatentIndex';
import { digestEnabled, digestSettingsLabel, enableSessionDigest, forgetAllSessionDigests, forgetSessionDigest, pruneSessionDigests, reviewSessionDigest } from '../../src/agent-core/memory/sessionDigest';
import type { TranscriptMessage } from '../../src/store/useTranscriptStore';
import type { ModelConfig } from '../../src/agent-core/types';

const config:ModelConfig={provider:'ollama',model:'qwen2.5:1.5b',baseUrl:'http://127.0.0.1:11434',temperature:0,maxTokens:256};
const scope=conversationScope([config])!, now=1700000000000;
type Pair=[TranscriptMessage,TranscriptMessage];
function pair(taskId:string,question:string,answer:string,when=now-100,recipient=scope):Pair {
  return [
    {id:'q_'+taskId,role:'user',content:question,source:'composer',taskId,timestamp:when},
    {id:'a_'+taskId,role:'assistant',content:answer,source:'agent',digestSource:'ordinary-chat/v1',taskId,timestamp:when+1,conversationScope:recipient},
  ];
}
function fixture(...older:Pair[]) {
  return [...older.flat(),...Array.from({length:4},(_,i)=>pair('recent'+i,'Ordinary turn '+i,'Routine reply '+i)).flat(),
    pair('next','Where was our telescope stored?','')[0]];
}
const old=()=>pair('old','Where is the telescope stored?','Shelf seven in the observatory. Extra private chatter not needed.');
const search=(rows:TranscriptMessage[],s='s',recipient=scope)=>collectSessionContext({[s]:rows},s,'next',recipient,true);
let map:Map<string,string>;
beforeEach(()=>{
  map=new Map(); vi.spyOn(Date,'now').mockReturnValue(now);
  vi.stubGlobal('localStorage',{get length(){return map.size;},key:(i:number)=>[...map.keys()][i]??null,
    getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>map.set(k,v),removeItem:(k:string)=>map.delete(k)});
});
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});
describe('session digest through production history collection',()=>{
  it('an unqualified call gets only recent ordinary history even with an enrolled, fully populated digest',()=>{
    enableSessionDigest('s');const rows=fixture(old()),valid=search(rows);
    expect(valid.notice).toContain('local digest');
    const unqualified=collectSessionContext({s:rows},'s','next',scope);
    expect(unqualified.messages).toHaveLength(8);
    expect(JSON.stringify(unqualified)).not.toContain('Shelf seven');expect(unqualified.assertDigestCurrent).toBeUndefined();
  });
  it('reports an unavailable digest write rather than claiming older evidence was retained',()=>{
    enableSessionDigest('s');const original=localStorage.setItem;localStorage.setItem=()=>{throw Error('full');};
    expect(search(fixture(old())).notice).toBeUndefined();
    expect(digestSettingsLabel('s')).toContain('could not be saved');
    localStorage.setItem=original;expect(search(fixture(old())).notice).toContain('revision 1');expect(digestSettingsLabel('s')).not.toContain('could not');
  });
  it('a corrupt transcript envelope cannot crash a normal request or grant access to any digest',()=>{
    enableSessionDigest('s');search(fixture(old()));
    for(const value of [null, [], {s:null}, {s:[null]}, {s:{}}, {other:fixture(old())}])
      expect(collectSessionContext(value as never,'s','next',scope)).toEqual({messages:[]});
  });
  it('does not persist or retrieve older chat before explicit session enrollment',()=>{
    expect(search(fixture(old())).messages).toHaveLength(8);
    expect(JSON.stringify(search(fixture(old())))).not.toContain('observatory'); expect(map.size).toBe(0);
  });
  it('retrieves real source excerpts with exact roles; persists and reuses the same version across reload',async()=>{
    expect(enableSessionDigest('s')).toBe(true);
    const rows=fixture(old()),r=search(rows);
    expect(r.messages).toContainEqual({role:'assistant',content:'[Earlier answer, excerpt] Shelf seven in the observatory.'});
    expect(r.messages).toHaveLength(8); expect(r.notice).toContain('revision 1');
    expect(JSON.stringify([...map.values()])).not.toContain('Extra private chatter');
    vi.resetModules();
    const fresh=await import('../../src/agent-core/sessionHistory');
    const restarted=fresh.collectSessionContext({s:rows},'s','next',scope,true);
    expect(restarted.messages).toEqual(r.messages);expect(restarted.notice).toEqual(r.notice);
    expect(()=>restarted.assertDigestCurrent!({s:rows},scope)).not.toThrow();
    expect(digestSettingsLabel('s')).toContain('revision 1');
    const updated=fixture(pair('old','Where is the telescope stored?','Shelf nine.'));
    expect(search(updated).notice).toContain('revision 2');
    expect(JSON.stringify(search(updated))).not.toContain('Shelf seven');
    expect(JSON.stringify([...map.values()])).not.toContain('Shelf seven');
  });
  it('pre-send lease blocks provider dispatch after revoke, source/private change, recipient substitution, stale version or expiry',()=>{
    enableSessionDigest('s');const rows=fixture(old());
    const attempt=(lease:ReturnType<typeof search>,live:TranscriptMessage[],recipient=scope)=>{
      const send=vi.fn();const run=()=>{lease.assertDigestCurrent!({s:live},recipient);send();};
      expect(run).toThrow('Session recall changed');expect(send).not.toHaveBeenCalled();
    };
    const lease=search(rows);expect(()=>lease.assertDigestCurrent!({s:rows},scope)).not.toThrow();
    attempt(lease,rows,conversationScope([{...config,model:'other'}])!);
    attempt(lease,rows.map(m=>m.id==='a_old'?{...m,privateFileTask:true}:m));
    attempt(lease,rows.map(m=>m.id==='a_old'?{...m,content:m.content+' changed outside excerpt.'}:m));
    attempt(lease,rows.filter(m=>m.id!=='q_old'));
    attempt(lease,[...rows,{...rows[0],id:'other_question'}]);
    search(fixture(pair('old','Where is the telescope stored?','Somewhere else.')));attempt(lease,rows);
    const original=search(rows);search(fixture());search(rows);attempt(original,rows);
    const restored=search(rows);forgetSessionDigest('s');enableSessionDigest('s');search(rows);attempt(restored,rows);
    const fresh=search(rows);vi.spyOn(Date,'now').mockReturnValue(now+7*86400000);attempt(fresh,rows);
  });
  it('rejects duplicate source identities, scoped collisions and tool/private rows',()=>{
    enableSessionDigest('s'); const hidden=pair('private','telescope private secret','excluded private answer');
    hidden[0].privateNoteTask=true;
    const suppressed=pair('file','telescope private file','excluded private file');suppressed[1].privateFileTask=true;
    const tool=pair('tool','telescope tool','excluded tool content');delete tool[1].conversationScope;
    const rows=fixture(hidden,suppressed,tool,old(),pair('old','duplicate source','excluded ambiguous answer'));
    expect(search(rows).notice).toBeUndefined();
    expect(JSON.stringify([...map.values()])).not.toMatch(/private answer|private file|tool content|ambiguous answer|Shelf seven/);
    expect(search(fixture(old()),'other').notice).toBeUndefined();
    for(const change of [{model:'another:1b'},{baseUrl:'http://127.0.0.1:2244'},{provider:'openai' as const,baseUrl:'https://example.test'}]){
      expect(JSON.stringify(search(fixture(old()),'s',conversationScope([{...config,...change}])!))).not.toContain('Shelf seven');
    }
  });
  it('never promotes legacy or selected action transcripts, including pending and failed workflow/MCP tasks',()=>{
    enableSessionDigest('s');
    const legacy=old();delete legacy[1].digestSource;
    const workflow=pair('workflow','Sensitive workflow input','Workflow summary');delete workflow[1].digestSource;
    const pending=pair('pending','Pending selected MCP detail','unused');
    const rows=fixture(legacy,workflow);rows.unshift(pending[0],{id:'failure',role:'system',source:'diagnostic',content:'Failed task',timestamp:now,taskId:'pending'});
    expect(search(rows).notice).toBeUndefined();expect(JSON.stringify([...map.values()])).not.toMatch(/Shelf seven|Sensitive workflow|MCP detail/);
  });
  it('deduplicates the same excerpt pair, prunes on source age, and never revives a deleted source',()=>{
    enableSessionDigest('s');
    const rows=fixture(old(),pair('same','Where is the telescope stored?','Shelf seven in the observatory. Other words.'));
    expect(search(rows).notice).toContain('Used 1'); expect(digestSettingsLabel('s')).toContain('1 saved turn');
    search(fixture());expect(digestSettingsLabel('s')).toContain('no eligible');
    expect(search(rows).notice).toContain('Used 1');
    vi.spyOn(Date,'now').mockReturnValue(now+7*86400000);pruneSessionDigests();
    expect([...map.values()].join('')).not.toContain('Shelf seven');expect(search(rows).notice).toBeUndefined();
  });
  it('revalidates a tampered or malformed cache against the exact live source and fails safely on unavailable storage',()=>{
    enableSessionDigest('s'); const rows=fixture(old());search(rows);
    const key=[...map.keys()].find(k=>k.includes('/cache/'))!;
    map.set(key,map.get(key)!.replace('Shelf seven','Not genuine'));expect(JSON.stringify(search(rows))).not.toContain('Not genuine');
    map.set(key,'{malformed');expect(search(fixture()).notice).toBeUndefined();expect(map.has(key)).toBe(false);
    vi.stubGlobal('localStorage',{getItem(){throw Error('unavailable');}});
    expect(search(rows).messages).toHaveLength(8);expect(digestEnabled('s')).toBe(false);
  });
  it('reveals only verified live excerpts; granular suppression retires outstanding lease and survives restart without saving text',async()=>{
    enableSessionDigest('s'); const rows=fixture(old(),pair('safe','Name a cloud','Cirrus.'));
    const lease=search(rows);const view=reviewSessionDigest('s',rows)!;
    expect(view.recipient).toContain('qwen2.5:1.5b');expect(view.revision).toBe(1);
    expect(reviewSessionDigest('other',rows)).toBeUndefined();
    const i=view.rows.findIndex(r=>r.answer.includes('Shelf seven'));
    expect(i).toBeGreaterThanOrEqual(0);
    expect(view.current(rows.map(m=>m.id==='a_old'?{...m,privateNoteTask:true}:m))).toBe(false);
    expect(view.suppress(i,rows)).toBe(true);
    expect(()=>lease.assertDigestCurrent!({s:rows},scope)).toThrow('Session recall changed');
    expect(view.suppress(i,rows)).toBe(false);
    expect([...map.values()].join('')).not.toContain('Shelf seven');
    vi.resetModules();const fresh=await import('../../src/agent-core/sessionHistory');
    expect(JSON.stringify(fresh.collectSessionContext({s:rows},'s','next',scope,true))).not.toContain('Shelf seven');
    expect(digestSettingsLabel('s')).toContain('1 saved turn');
    expect(reviewSessionDigest('s',rows)?.rows.map(r=>r.answer)).toEqual(['Cirrus.']);
    const tombKey=[...map.keys()].find(k=>k.includes('suppressed'))!;
    expect(map.get(tombKey)).not.toMatch(/telescope|observatory/);
    vi.spyOn(Date,'now').mockReturnValue(now+7*86400000);pruneSessionDigests();expect(map.has(tombKey)).toBe(false);
  });
  it('keeps both confirmed different-turn exclusions when another tab writes during the first commit',async()=>{
    enableSessionDigest('s');
    const rows=fixture(old(),pair('second','Which telescope?','The second private synthetic answer.'));
    const lease=search(rows),a=reviewSessionDigest('s',rows)!,b=reviewSessionDigest('s',rows)!;
    const ai=a.rows.findIndex(r=>r.answer.includes('Shelf seven')),bi=b.rows.findIndex(r=>r.answer.includes('second private'));
    expect(ai).toBeGreaterThanOrEqual(0);expect(bi).toBeGreaterThanOrEqual(0);
    const original=localStorage.setItem;let launched=false,secondResult=false;
    // Same-generation interleaving: A has validated its review and entered
    // the exclusion write, B now independently confirms a different turn
    // and finishes before A's setItem returns.
    localStorage.setItem=(k:string,v:string)=>{
      if(!launched&&k.includes('/suppressed/')){
        launched=true;secondResult=b.suppress(bi,rows);
      }
      original(k,v);
    };
    const firstResult=a.suppress(ai,rows);
    localStorage.setItem=original;
    expect(launched).toBe(true);expect(secondResult).toBe(true);
    // Inspect the reconstructed request before checking A's acknowledgement:
    // even an attempted suppression must not erase B's confirmed exclusion.
    const result=search(rows);
    expect(JSON.stringify(result)).not.toContain('second private');
    expect(JSON.stringify(result)).not.toContain('Shelf seven');
    expect(firstResult).toBe(true);
    expect(()=>lease.assertDigestCurrent!({s:rows},scope)).toThrow('Session recall changed');
    expect([...map.keys()].filter(k=>k.includes('/suppressed/'))).toHaveLength(2);
    expect([...map.values()].join('')).not.toMatch(/Shelf seven|second private/);
    vi.resetModules();const fresh=await import('../../src/agent-core/sessionHistory');
    expect(JSON.stringify(fresh.collectSessionContext({s:rows},'s','next',scope,true))).not.toMatch(/Shelf seven|second private/);
    expect(forgetSessionDigest('s')).toBe(true);expect([...map.keys()]).toEqual([]);
  });
  it('retires a stale in-progress cache write if another tab suppresses its source before dispatch',()=>{
    enableSessionDigest('s');const rows=fixture(old());search(rows);
    const review=reviewSessionDigest('s',rows)!;
    const updated=fixture(old(),pair('different','Name a cloud','Cirrus.'));
    const original=localStorage.setItem;let launched=false,confirmed=false;
    localStorage.setItem=(k:string,v:string)=>{
      if(!launched&&k.includes('/cache/')){
        launched=true;confirmed=review.suppress(0,rows);
      }
      original(k,v);
    };
    const result=search(updated);localStorage.setItem=original;
    expect(launched).toBe(true);expect(confirmed).toBe(true);
    expect(JSON.stringify(result)).not.toContain('Shelf seven');
    expect([...map.values()].join('')).not.toContain('Shelf seven');
    expect(JSON.stringify(search(updated))).not.toContain('Shelf seven');
    expect(reviewSessionDigest('s',updated)?.rows.map(x=>x.answer)).toEqual(['Cirrus.']);
  });
  it('a revocation and new enrollment during an exclusion write never suppresses the new generation or leaves an active old leaf',()=>{
    enableSessionDigest('s');const rows=fixture(old());search(rows);
    const review=reviewSessionDigest('s',rows)!,pref=[...map.keys()].find(k=>k.includes('/enabled/'))!,oldEnrollment=map.get(pref);
    const original=localStorage.setItem;let launched=false;
    localStorage.setItem=(k:string,v:string)=>{
      if(!launched&&k.includes('/suppressed/')){
        launched=true;expect(forgetSessionDigest('s')).toBe(true);expect(enableSessionDigest('s')).toBe(true);
      }
      original(k,v);
    };
    expect(review.suppress(0,rows)).toBe(false);localStorage.setItem=original;
    expect(launched).toBe(true);expect(map.get(pref)).not.toBe(oldEnrollment);
    expect([...map.keys()].some(k=>k.includes('/suppressed/'))).toBe(false);
    expect(JSON.stringify(search(rows))).toContain('Shelf seven');
  });
  it('reads valid legacy exclusions without rewriting them; mixed-format markers and expiry stay safe',()=>{
    enableSessionDigest('s');const rows=fixture(old(),pair('second','Which telescope?','The second synthetic answer.'));
    const enrollment=map.get('manus-session-digest/v1/enabled/s')!;
    const legacy='manus-session-digest/v1/suppressed/s';
    const raw=JSON.stringify({format:1,enrollment,rows:[{task:'old',q:'q_old',a:'a_old',until:now+7*86400000-100}]});
    map.set(legacy,raw);
    expect(JSON.stringify(search(rows))).not.toContain('Shelf seven');
    const review=reviewSessionDigest('s',rows)!;
    expect(review.rows.map(r=>r.answer)).toEqual(['The second synthetic answer.']);
    expect(review.suppress(0,rows)).toBe(true);
    expect(map.get(legacy)).toBe(raw);
    expect(JSON.stringify(search(rows))).not.toMatch(/Shelf seven|second synthetic answer/);
    vi.spyOn(Date,'now').mockReturnValue(now+7*86400000);pruneSessionDigests();
    expect([...map.keys()].filter(k=>k.includes('/suppressed/'))).toHaveLength(0);
  });
  it('cleans an interrupted same-generation stale cache on restart without reviving any suppression',async()=>{
    enableSessionDigest('s');const rows=fixture(old());search(rows);
    const cache=[...map.keys()].find(k=>k.includes('/cache/'))!,stale=map.get(cache)!;
    expect(reviewSessionDigest('s',rows)!.suppress(0,rows)).toBe(true);
    // Simulate a competing stale write that was interrupted before its
    // post-write exclusion check could discard the copy.
    map.set(cache,stale);
    expect(digestSettingsLabel('s')).toContain('needs rebuilding');
    expect(reviewSessionDigest('s',rows)).toBeUndefined();
    vi.resetModules();await import('../../src/agent-core/memory/sessionDigest');
    expect(map.has(cache)).toBe(false);expect([...map.keys()].filter(k=>k.includes('/suppressed/'))).toHaveLength(1);
    expect(JSON.stringify(search(rows))).not.toContain('Shelf seven');
  });
  it('checks exact suppression leaves even if concurrent storage enumeration misses one',()=>{
    enableSessionDigest('s');const rows=fixture(old());const lease=search(rows);
    expect(reviewSessionDigest('s',rows)!.suppress(0,rows)).toBe(true);
    const original=localStorage.key;const tomb=[...map.keys()].find(k=>k.includes('/suppressed/'))!;
    // Model a moving key index: direct getItem still sees the committed leaf.
    localStorage.key=(i:number)=>{const key=original(i);return key===tomb?null:key;};
    expect(JSON.stringify(search(rows))).not.toContain('Shelf seven');
    expect(()=>lease.assertDigestCurrent!({s:rows},scope)).toThrow('Session recall changed');
    localStorage.key=original;
  });
  it('pauses recall on an over-cap active exclusion set rather than ignoring a possibly suppressed turn',()=>{
    enableSessionDigest('s');const rows=fixture(old());
    const enrollment=map.get('manus-session-digest/v1/enabled/s')!;
    const prefix='manus-session-digest/v1/suppressed/s/'+enrollment+'/';
    for(let i=0;i<201;i++)map.set(prefix+'t'+i+'/q'+i+'/a'+i+'/'+(now+7*86400000-100),'1');
    expect(JSON.stringify(search(rows))).not.toContain('Shelf seven');
    expect(digestSettingsLabel('s')).toContain('paused: exclusions unavailable');
    expect(forgetSessionDigest('s')).toBe(true);
    expect([...map.keys()]).toEqual([]);
  });
  it('a malformed exclusion never re-enables an explicitly suppressed turn',()=>{
    enableSessionDigest('s');const rows=fixture(old());search(rows);
    const view=reviewSessionDigest('s',rows)!;view.suppress(0,rows);
    const tomb=[...map.keys()].find(k=>k.includes('/suppressed/'))!;map.set(tomb,'not-json');
    expect(JSON.stringify(search(rows))).not.toContain('Shelf seven');expect(digestSettingsLabel('s')).toContain('paused');
    forgetSessionDigest('s');expect(map.has(tomb)).toBe(false);
  });
  it('cleans orphaned cache on cold restart after interrupted cross-tab deletion',async()=>{
    enableSessionDigest('s');search(fixture(old()));
    map.delete([...map.keys()].find(k=>k.includes('/enabled/'))!);
    expect([...map.values()].join('')).toMatch(/Shelf seven/);
    vi.resetModules();await import('../../src/agent-core/memory/sessionDigest');
    expect([...map.values()].join('')).not.toMatch(/Shelf seven/);
  });
  it('erases only the chosen session or all enrollments; accurate after restart',async()=>{
    enableSessionDigest('s');enableSessionDigest('other');
    search(fixture(old()));search(fixture(old()),'other');
    const {useTranscriptStore}=await import('../../src/store/useTranscriptStore');
    useTranscriptStore.getState().clearSessionTranscript('s');
    expect(digestEnabled('s')).toBe(false); expect(digestEnabled('other')).toBe(true);
    expect([...map.keys()].filter(k=>k.startsWith('manus-session-digest')&&k.endsWith('/s'))).toHaveLength(0);
    useTranscriptStore.getState().clearAllTranscripts();
    expect([...map.keys()].filter(k=>k.startsWith('manus-session-digest'))).toHaveLength(0);
    expect(forgetSessionDigest('s')).toBe(true);expect(forgetAllSessionDigests()).toBe(true);
  });
});
describe('local corpus-derived vectors',()=>{
  it('learns a relation through shared corpus terms, without literal overlap or fabricated scores for unseen queries',()=>{
    const docs=['kitten feline adoption','feline adoption shelter','gravel road trailer','trailer hitch gravel'];
    const found=localLatentRanks(docs,'kitten');
    expect(found[0].index).toBe(0);expect(found.map(r=>r.index)).toContain(1);
    expect(found.map(r=>r.index)).not.toContain(2);
    expect(localLatentRanks(docs,'astronomy')).toEqual([]);
    expect(localLatentRanks(Array(17).fill('x'),'x')).toEqual([]);
  });
});
