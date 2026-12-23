import { describe, it, expect } from 'vitest';
import { reviewDraft, selectTeam } from '../../src/agent-core/reviewTeam';
import type { ModelProvider } from '../../src/agent-core/os';
import type { AgentEvent, Message } from '../../src/agent-core/types';

function mock(replies: Array<string | Error>,onCall?:()=>void) {
  const calls: Message[][] = [];
  const provider: ModelProvider = {async *chat(messages) {
    calls.push(messages); onCall?.(); const s = replies.shift();
    if(s instanceof Error) throw s;
    if(s) yield {type:'text',text:s};
  }};
  return {calls,provider};
}
const brief = (text:string,mode='Auto') => 'Manus command brief\nMode: '+mode+' - review and comparison guidance\nEnabled context:\n- Web: source comparison\nUser objective:\n'+text;
const noop=()=>{};
const trustedBrief = { allowCommandBrief: true } as const;
describe('bounded same-provider review team',()=>{
  it('routes the objective, not composer boilerplate or every occurrence of a verb',()=>{
    expect(selectTeam(brief('Say hello'), trustedBrief).reviewers).toEqual([]);
    expect(selectTeam('What is a code review?').reviewers).toEqual([]);
    expect(selectTeam(brief('Review this abstract.'), trustedBrief).reviewers).toEqual(['reviewer']);
    expect(selectTeam('Please compare walking and cycling.').reviewers).toEqual(['reviewer','alternative']);
    expect(selectTeam(brief('Outline a plan','Research'), trustedBrief).reviewers).toHaveLength(2);
    expect(selectTeam(brief('What changed?','Review'), trustedBrief).reviewers).toHaveLength(1);
    expect(selectTeam(brief('/solo Compare apples and pears','Research'), trustedBrief)).toEqual({objective:'Compare apples and pears',primaryTask:brief('Compare apples and pears','Research'),reviewers:[]});
    expect(selectTeam('/panel').reviewers).toEqual([]);
  });
  it('only accepts a standalone team directive and trusts brief metadata only from the composer',()=>{
    for(const literal of ['/panel-report','/review.csv','/solo.json','/panel/path','/review: notes','/panel_2026','/panel?query']) {
      expect(selectTeam(literal)).toEqual({objective:literal,primaryTask:literal,reviewers:[]});
      expect(selectTeam(brief(literal),trustedBrief)).toEqual({objective:literal,primaryTask:brief(literal),reviewers:[]});
    }
    expect(selectTeam('/review\tCheck this').reviewers).toEqual(['reviewer']);
    expect(selectTeam('/PANEL\nCheck this').reviewers).toEqual(['reviewer','alternative']);
    expect(selectTeam('/solo Compare this',{composerMode:'Research'}).reviewers).toEqual([]);
    const raw=brief('/panel Fictional example','Research');
    expect(selectTeam(raw)).toEqual({objective:raw,primaryTask:raw,reviewers:[]});
    expect(selectTeam(raw,{composerMode:'Review'}).reviewers).toEqual(['reviewer']);
    expect(selectTeam(raw,trustedBrief).reviewers).toEqual(['reviewer','alternative']);
  });
  it('single primary with no helpers adds zero provider requests',async()=>{
    const x=mock([]); expect(await reviewDraft(selectTeam('Add 2+2'),'4',x.provider,new AbortController().signal,noop)).toBe('4');
    expect(x.calls).toHaveLength(0);
  });
  it('two distinct helper contexts, then bounded review synthesis; no sibling sees another note',async()=>{
    const x=mock(['note-X','note-Y','combined']); const ev:AgentEvent[]=[];
    const out=await reviewDraft(selectTeam('/panel Draft an answer'),'base',x.provider,new AbortController().signal,e=>{ev.push(e);});
    expect(out).toBe('combined'); expect(x.calls).toHaveLength(3);
    expect(x.calls[0][0].content).not.toEqual(x.calls[1][0].content);
    expect(x.calls[1][1].content).not.toContain('note-X');
    expect(JSON.parse(x.calls[2][1].content).reviews.map((r:{note:string})=>r.note)).toEqual(['note-X','note-Y']);
    expect(ev.filter(e=>e.type==='orchestrator_event' && e.eventType==='sub_agent_spawned')).toHaveLength(2);
    expect(ev.filter(e=>e.type==='final_answer')).toHaveLength(0);
  });
  it('preserves tool-bearing primary output verbatim and only appends labeled advice',async()=>{
    const x=mock(['opinion','review text']);
    expect(await reviewDraft(selectTeam('/review count items'),'Observed: 4',x.provider,new AbortController().signal,noop,true)).toBe('Observed: 4\n\nReview (no further tools used): review text');
  });
  it('continues with remaining reviewer if one fails; never retries unbounded',async()=>{
    const x=mock([new Error('timeout'),'other','result']);
    expect(await reviewDraft(selectTeam('/panel Draft'),'base',x.provider,new AbortController().signal,noop)).toBe('result');
    expect(JSON.parse(x.calls[2][1].content).reviews).toHaveLength(1);
  });
  it('retains original answer for missing reviews or failed synthesis',async()=>{
    for(const replies of [[''],['x'.repeat(3001)],['valid',new Error('failed')]]){
      const x=mock(replies);expect(await reviewDraft(selectTeam('/review Draft'),'base',x.provider,new AbortController().signal,noop)).toMatch(/^base\n\nReview .*unavailable/);
    }
  });
  it('cancels immediately without calling another helper or delivering partial answers',async()=>{
    const ac=new AbortController();const x=mock(['first','second','final'],()=>ac.abort());
    await expect(reviewDraft(selectTeam('/panel Draft'),'base',x.provider,ac.signal,noop)).rejects.toThrow();
    expect(x.calls).toHaveLength(1);
  });
});
