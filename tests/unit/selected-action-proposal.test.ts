import {describe,expect,it} from 'vitest';
import {parseSelectedActionProposal,selectedActionProposalSchema,selectedActionProposalMessages} from '../../src/agent-core/selectedActionProposal';
const action='MCP.callSelectedLocal',reference='a2222222-2222-4222-8222-222222222222';
describe('generic typed selected action proposal, not authority',()=>{
  it('schema contains no expected action, reference or result; refusal is an independent valid shape',()=>{
    const schema=JSON.stringify(selectedActionProposalSchema());
    for(const value of [action,reference,'Workflow.runTextPreset','Split training notes','answer'])expect(schema).not.toContain(value);
    expect(selectedActionProposalMessages(action,reference)[1].content).toBe(JSON.stringify({action,reference}));
    expect(parseSelectedActionProposal('{"kind":"refuse","action":"","reference":""}',action,reference)).toEqual({kind:'refuse'});
    const exact=JSON.stringify({kind:'invoke',action,reference});
    expect(parseSelectedActionProposal(exact,action,reference)).toEqual({kind:'invoke',action,reference});
    expect(parseSelectedActionProposal('{"kind":"invoke","action":"Workflow.runTextPreset","reference":"Split training notes"}',
      'Workflow.runTextPreset','Split training notes')).toEqual({kind:'invoke',action:'Workflow.runTextPreset',reference:'Split training notes'});
  });
  it('rejects wrong/substituted values, malformed shorthand, mixed refusal, unknown fields and duplicate identities',()=>{
    const exact={kind:'invoke',action,reference},good=JSON.stringify(exact);
    for(const raw of ['Workflow.runTextPreset "Split training notes"','Action: '+action+'\nAction Input: '+JSON.stringify({id:reference}),
      'Final Answer: done', '```json\n'+good+'\n```',good+' extra', JSON.stringify({...exact,action:'Browser.readSelectedDocument'}),
      JSON.stringify({...exact,reference:reference.toUpperCase()}),JSON.stringify({...exact,reference:' '+reference}),
      '{"kind":"refuse","action":"MCP.callSelectedLocal","reference":""}',JSON.stringify({...exact,answer:4}),
      good.replace('"reference":','"reference":"collision","reference":'),JSON.stringify({...exact,reference:reference+'\u202e'}),
      JSON.stringify({...exact,reference:'x'.repeat(129)}),'{"kind":"invoke","action":"MCP.callSelectedLocal"}']){
      expect(()=>parseSelectedActionProposal(raw,action,reference)).toThrow();
    }
  });
});
