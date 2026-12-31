import {describe,it,expect} from 'vitest';
import {LocalTextPluginSession,exampleTextPlugin} from '../../src/agent-core/plugins/LocalTextPlugin';
describe('explicit local text plugin',()=>{
  it('loads a reviewed, data-only recipe and runs exactly the approved input once',()=>{
    const session=new LocalTextPluginSession(()=>true),plugin=session.review(exampleTextPlugin);
    expect(()=>session.prepare(plugin,'a')).toThrow(/current/);
    session.enable(plugin);
    expect(()=>session.enable(plugin)).toThrow(/current/);
    const input=' a \n\n b \n c ';const request=session.prepare(plugin,input);
    expect(Object.isFrozen(request.plugin.steps)).toBe(true);expect(request.input).toBe(input);
    expect(()=>session.run({...request})).toThrow(/current/);
    expect(session.run(request)).toBe('3');expect(()=>session.run(request)).toThrow(/current/);
  });
  it('rejects executable metadata, unknown permissions, duplicate fields and operations outside the closed language',()=>{
    const s=new LocalTextPluginSession(()=>true);
    const m=JSON.parse(exampleTextPlugin);
    for(const data of [JSON.stringify({...m,entry:'main.js'}),JSON.stringify({...m,permissions:['network']}),
      JSON.stringify({...m,steps:['send-data']}),exampleTextPlugin.replace('"name":','"name":"decoy","name":'),
      JSON.stringify({...m,steps:[]}),JSON.stringify({...m,name:'bidi\u202e'}),JSON.stringify({...m,steps:Array(5).fill('trim-lines')})]){
      expect(()=>s.review(data)).toThrow();
    }
  });
  it('rejects oversized or ambiguous input before dispatch; denied or stale reviews grant no access',()=>{
    let active=true;
    const s=new LocalTextPluginSession(()=>active),p=s.review(exampleTextPlugin);s.enable(p);
    expect(()=>s.prepare(p,'🍀'.repeat(1025))).toThrow(/4 KiB/);
    expect(()=>s.prepare(p,'x\u202ey')).toThrow(/control/);
    const denied=s.prepare(p,'first');s.cancelRun();expect(()=>s.run(denied)).toThrow();
    const old=s.prepare(p,'second');active=false;expect(()=>s.run(old)).toThrow();active=true;expect(()=>s.prepare(p,'second')).toThrow();
  });
  it('unload and new recipe review retire outstanding inputs/old recipe handles',()=>{
    const s=new LocalTextPluginSession(()=>true),a=s.review(exampleTextPlugin);s.enable(a);
    const invocation=s.prepare(a,'private');s.clear();expect(()=>s.run(invocation)).toThrow();
    const b=s.review(exampleTextPlugin);s.enable(b);expect(()=>s.prepare(a,'test')).toThrow();
    const one=s.prepare(b,'one');s.prepare(b,'two');expect(()=>s.run(one)).toThrow();
  });
});
