import {describe,it,expect} from 'vitest';
import {assignedWorkerReplySchema} from '../../src/agent-core/genuineTeamWorkerMessages';
import {checkAnswer,readPlan} from '../../src/agent-core/genuineTeamContracts';
const a=(tool:'Utility.wordCount'|'Utility.slugify')=>readPlan(JSON.stringify({mode:'team',assignments:[
  {title:'Assigned helper',task:'Use the approved local utility',tools:[tool],literalText:'red fox'}]})).assignments[0];
describe('actual observation guides the model without putting the answer in the grammar',()=>{
  it('assigned count response permits the type, not a prescribed constant or null; the original parser still checks the answer',()=>{
    const r=a('Utility.wordCount'),schema=assignedWorkerReplySchema(r,'answer',7);
    expect(schema).toEqual({type:'object',properties:{answer:{type:'number'}},required:['answer'],additionalProperties:false});
    expect(schema).toEqual(assignedWorkerReplySchema(r,'answer',13));
    expect(Object.isFrozen(schema.properties)).toBe(true);
    expect(()=>assignedWorkerReplySchema(r,'answer','7')).toThrow();
    expect(()=>assignedWorkerReplySchema(r,'answer',-1)).toThrow();
    for(const raw of ['{"answer":8}','{"answer":"7"}','{"answer":null}','{"answer":7,"explanation":"seven"}','There are 7 words.'])
      expect(()=>checkAnswer(raw,7)).toThrow();
    expect(()=>checkAnswer('{"answer":7}',7)).not.toThrow();
  });
  it('a slug answer permits any string at the grammar layer and still requires the exact observed slug',()=>{
    const r=a('Utility.slugify');expect(assignedWorkerReplySchema(r,'answer','sun-sea').properties).toEqual({answer:{type:'string'}});
    expect(assignedWorkerReplySchema(r,'answer','').properties).toEqual({answer:{type:'string'}});
    expect(()=>assignedWorkerReplySchema(r,'answer',7)).toThrow();
    expect(()=>checkAnswer('{"answer":"different"}','sun-sea')).toThrow();
  });
});
