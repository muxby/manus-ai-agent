import {expect,it} from 'vitest';
import {writeWhileEnrolled} from '../../src/agent-core/memory/retainedLocalWrite';
function interleave(switchDuringWrite:boolean, newerOwnsCache=false){
  const records=new Map([['enabled','A']]);
  return {records,store:{
    getItem:(key:string)=>records.get(key)??null,
    setItem:(key:string,value:string)=>{
      // Simulate actions from a second tab between separate localStorage calls.
      if(switchDuringWrite){records.delete('enabled');records.delete('cache');}
      records.set(key,value);
      if(newerOwnsCache){records.set('enabled','B');records.set('cache','new-generation');}
    },removeItem:(key:string)=>records.delete(key),
  } as unknown as Storage};
}
it('removes a lost-generation write after concurrent forget; does not remove a newer generation’s snapshot',()=>{
  const old=interleave(true);expect(writeWhileEnrolled(old.store,'enabled','cache','A','private bytes')).toBe(false);
  expect(old.records.size).toBe(0);
  const newer=interleave(true,true);expect(writeWhileEnrolled(newer.store,'enabled','cache','A','old bytes')).toBe(false);
  expect(newer.records.get('cache')).toBe('new-generation');
});
it('revoked enrollment cannot write or revive a previous cache',()=>{
  const {store,records}=interleave(false);records.delete('enabled');
  expect(writeWhileEnrolled(store,'enabled','cache','A','private bytes')).toBe(false);expect(records.has('cache')).toBe(false);
});
