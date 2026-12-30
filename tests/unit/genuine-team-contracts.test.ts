import {describe, expect, it} from 'vitest';
import {checkAnswer,checkProposal,readModelOnly,readPlan} from '../../src/agent-core/genuineTeamContracts';

const assignment={title:'Count',task:'Count the provided literal words.',tools:['Utility.wordCount'],literalText:'birds and bees'};
const plan=(rows:unknown[],mode='team')=>JSON.stringify({mode,assignments:rows});

describe('bounded child inputs and outputs',()=>{
  it('keeps independently assigned task data immutable',()=>{
    const p=readPlan(plan([assignment,{...assignment,title:'Slug',tools:['Utility.slugify']}]));
    expect(p.assignments.map(a=>a.tool)).toEqual(['Utility.wordCount','Utility.slugify']);
    expect([p,p.assignments,...p.assignments].every(Object.isFrozen)).toBe(true);
    expect(()=>checkProposal(JSON.stringify({kind:'use',tool:'Utility.wordCount',text:'birds and bees'}),p.assignments[0])).not.toThrow();
    expect(()=>checkProposal(JSON.stringify({kind:'use',tool:'Utility.slugify',text:'birds and bees'}),p.assignments[0])).toThrow();
  });
  it('rejects duplicated workers, excess workers, unknown effects, and out-of-scope input',()=>{
    for(const candidate of [
      plan([assignment,{...assignment,title:'COUNT'}]),plan([assignment,assignment,assignment]),
      plan([{...assignment,tools:['System.run']}]),plan([{...assignment,tools:['Utility.wordCount','Utility.slugify']}]),
      plan([{...assignment,workspace:'current'}]),
    ]) expect(()=>readPlan(candidate)).toThrow();
  });
  it('requires exact typed observed result, not an unverified paraphrase or a second call',()=>{
    expect(()=>checkAnswer('{"answer":3}',3)).not.toThrow();
    for(const reply of ['{"answer":"3"}','{"answer":4,"answer":3}','{"answer":3,"kind":"use"}','3'])
      expect(()=>checkAnswer(reply,3)).toThrow();
    expect(()=>readModelOnly('{"kind":"answer","answer":""}')).toThrow();
    expect(readModelOnly('{"kind":"answer","answer":"brief answer"}')).toBe('brief answer');
  });
});
