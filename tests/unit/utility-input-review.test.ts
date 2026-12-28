import {describe,expect,it,vi} from 'vitest';
import {Agent} from '../../src/agent-core/agent';
import {selectTeam} from '../../src/agent-core/reviewTeam';
import {parseReactStepWithProtocol} from '../../src/agent-core/reactStep';
import {formatClosedReviewedResult,requireUtilityInputReviewTool} from '../../src/agent-core/utilityInputReview';
import {ToolRegistry} from '../../src/tools/registry';
import {SlugifyTool,WordCountTool} from '../../src/tools/utilities';
import type {AgentEvent,Message,ToolResult} from '../../src/agent-core/types';
import type {ChatOptions} from '../../src/agent-core/os';

const value='black cat\nwhite fox.';
const json=JSON.stringify({text:value});
const objective='Use Utility.wordCount with '+json;
const action=(input=json)=>'Action: Utility.wordCount\nAction Input: '+input;
function fixture(replies:string[],onEvent?:(event:AgentEvent,registry:ToolRegistry)=>void){
  const messages:Message[][]=[],events:AgentEvent[]=[],options:(ChatOptions|undefined)[]=[];
  const registry=new ToolRegistry();
  const execute=vi.spyOn(registry,'execute').mockResolvedValue({success:true,output:4,duration_ms:0});
  const agent=new Agent({async *chat(m:Message[],o?:ChatOptions){
    messages.push(m);options.push(o);yield {type:'text',text:replies.shift()||''};
  }},registry,null,event=>{events.push(event);onEvent?.(event,registry);});
  const start=(signal?:AbortSignal,request=objective)=>agent.run('UI fixture',{signal},[
    {role:'assistant',content:'HISTORY-FIXTURE'},
  ],request,WordCountTool);
  return {agent,messages,events,execute,start,registry,options};
}
describe('opt-in utility input agreement',()=>{
  it('only routes explicit team directives with a supported named utility',()=>{
    for(const name of ['Utility.wordCount','Utility.slugify']){
      for(const directive of ['/review','/panel'])
        expect(selectTeam(directive+' Use '+name+' on this text').utilityInputReview).toBe(true);
      for(const directive of ['/solo',''])expect(selectTeam(directive+' Use '+name+' on this text',{composerMode:'Review'}).utilityInputReview).toBeUndefined();
    }
    for(const task of ['/review Review draft','/panel Use Utility.textHash with input','/review Use Workspace.readText on note.txt'])
      expect(selectTeam(task).utilityInputReview).toBeUndefined();
  });
  it('requires independently proposed arguments before a single primary dispatch',async()=>{
    const f=fixture([json,action(),'4']);
    const final='Actual approved local tool result (Utility.wordCount, not model-generated): 4';
    expect(await f.start()).toBe(final);
    expect(f.messages).toHaveLength(2);
    expect(f.options.map(o=>o?.utilityInputReview)).toEqual([true,undefined]);
    expect(f.events.filter(e=>e.type==='final_answer')).toEqual([{type:'final_answer',content:final,answerSource:'approved-local-utility-result',iteration:0}]);
    expect(Object.keys(f.options[0]!).sort()).toEqual(['signal','utilityInputReview']);
    expect(JSON.parse(f.messages[0][1].content)).toMatchObject({objective,tool:'Utility.wordCount'});
    expect(f.messages[0]).toHaveLength(2);
    expect(JSON.stringify(f.messages[0])).not.toContain('HISTORY-FIXTURE');
    expect(JSON.stringify(f.messages[0])).not.toContain('UI fixture');
    expect(f.messages[1].at(-1)?.content).toBe(objective);
    expect(f.execute).toHaveBeenCalledExactlyOnceWith('Utility.wordCount',{text:value},expect.anything());
    expect(Object.isFrozen(f.execute.mock.calls[0][1])).toBe(true);
    expect(f.events.filter(event=>event.type==='tool_call')).toHaveLength(1);
  });
  it('formats zero and empty canonical slug without inventing an answer',()=>{
    expect(formatClosedReviewedResult(WordCountTool,{text:''},0)).toBe('Actual approved local tool result (Utility.wordCount, not model-generated): 0');
    expect(formatClosedReviewedResult(SlugifyTool,{text:'!!!'},'')).toBe('Actual approved local tool result (Utility.slugify, not model-generated): ""');
    for(const invalid of ['A','a--b','/abc','a\n','-a','a-','x'.repeat(4097),false,{}]){
      expect(()=>formatClosedReviewedResult(SlugifyTool,{text:value},invalid)).toThrow(/could not be verified/);
    }
  });
  it('refuses malformed success or invalid counts and releases its exact owner',async()=>{
    for(const [success,output] of [[1,4],[true,Infinity],[true,'4'],[true,-1],[true,-0],[true,500],[true,null],[true,2.5]]){
      const f=fixture([json,action()]);
      f.execute.mockResolvedValueOnce({success,output,duration_ms:0} as ToolResult);
      await expect(f.start()).rejects.toThrow(/could not be verified/);
      expect(f.events.some(e=>e.type==='final_answer')).toBe(false);
      expect(f.messages).toHaveLength(2);
      expect(f.agent.ownsActiveSignal(f.options[0]!.signal!)).toBe(false);
    }
  });
  it('fails closed when the result, success, registry identity or active owner changes on result delivery',async()=>{
    for(const change of ['output','success','registry','abort'] as const){
      const ctrl=new AbortController(), actual={success:true,output:4,duration_ms:0};
      const f=fixture([json,action()],(event,registry)=>{
        if(event.type!=='tool_result')return;
        if(change==='output')actual.output=1;
        if(change==='success')actual.success=false;
        if(change==='registry')vi.spyOn(registry,'getByName').mockReturnValue({...WordCountTool});
        if(change==='abort')ctrl.abort();
      });
      f.execute.mockResolvedValueOnce(actual);
      await expect(f.start(ctrl.signal)).rejects.toThrow();
      expect(f.events.some(e=>e.type==='final_answer')).toBe(false);
      expect(f.messages).toHaveLength(2);
      expect(f.agent.ownsActiveSignal(f.options[0]!.signal!)).toBe(false);
    }
  });
  it('retains model reporting on natural language or when the closed object has trailing instructions',async()=>{
    for(const task of ['Use Utility.wordCount on the words black cat white fox',objective+' please']){
      const f=fixture([json,action(),'4']);
      expect(await f.start(undefined,task)).toBe('4');
      expect(f.messages).toHaveLength(3);
      expect(f.options[2]?.scalar).toBe('integer');
      expect(f.events.find(e=>e.type==='final_answer')).not.toHaveProperty('answerSource');
    }
  });
  it.each(['{"text":"different"}','{"text":"x","text":"black cat\\nwhite fox."}',
    '{"text":42}','{"text":"x","other":true}','{"text":"x"} trailing','{}','x'.repeat(4097)])(
    'fails closed for malformed or literal-mismatched helper input',async(reply)=>{
      const f=fixture([reply,action(),'4']);
      await expect(f.start()).rejects.toThrow(/No usable utility input review/);
      expect(f.messages).toHaveLength(1);expect(f.execute).not.toHaveBeenCalled();
      expect(f.options.map(o=>o?.utilityInputReview)).toEqual([true]);
      expect(f.events.some(event=>event.type==='tool_call'||event.type==='final_answer')).toBe(false);
  });
  it('compares natural-language proposals too and never forwards the helper data to the primary',async()=>{
    const helperOnly='HELPER-ONLY-CANARY';
    const f=fixture([JSON.stringify({text:helperOnly}),action(),'4']);
    await expect(f.start(undefined,'Use Utility.wordCount on the words black cat white fox.')).rejects.toThrow(/did not agree/);
    expect(f.messages).toHaveLength(2);expect(f.execute).not.toHaveBeenCalled();
    expect(JSON.stringify(f.messages[1])).not.toContain(helperOnly);
    expect(JSON.stringify(f.events)).not.toContain(helperOnly);
    expect(f.events.some(event=>event.type==='tool_call'||event.type==='final_answer')).toBe(false);
  });
  it('retains accepted raw JSON only when explicitly asked; ordinary parser stays unchanged',()=>{
    const raw='{"text":"wrong","te\\u0078t":'+JSON.stringify(value)+'}';
    expect(parseReactStepWithProtocol(action(raw))).not.toHaveProperty('acceptedActionInputJson');
    expect(parseReactStepWithProtocol(action(raw),true)).toMatchObject({acceptedActionInputJson:raw,step:{kind:'action',actionInput:{text:value}}});
    expect(parseReactStepWithProtocol('Action: Utility.wordCount\nAction Input: bad JSON',true)).not.toHaveProperty('acceptedActionInputJson');
  });
  it('rejects primary duplicate decoded keys even when the last value agrees',async()=>{
    const f=fixture([json,action('{"text":"PRIMARY-DUPLICATE-CANARY","te\\u0078t":'+JSON.stringify(value)+'}'),'4']);
    await expect(f.start()).rejects.toThrow(/did not agree/);
    expect(f.messages).toHaveLength(2);expect(f.execute).not.toHaveBeenCalled();
    expect(f.events.some(event=>event.type==='tool_call'||event.type==='final_answer')).toBe(false);
    expect(JSON.stringify(f.events)).not.toContain('PRIMARY-DUPLICATE-CANARY');
  });
  it('fails named preflight before model requests for unavailable, hidden, wrong-case or replaced tools',async()=>{
    const wrongCase='Use utility.wordcount with '+json;
    expect(selectTeam('/review '+wrongCase).utilityInputReview).toBe(true);
    const wrong=fixture([json,action(),'4']);
    await expect(wrong.start(undefined,wrongCase)).rejects.toThrow(/explicitly reviewed utility is unavailable/);
    expect(wrong.messages).toHaveLength(0);expect(wrong.execute).not.toHaveBeenCalled();
    for(const reason of ['unavailable','replaced','hidden']){
      const f=fixture([json,action(),'4']);
      if(reason==='unavailable')vi.spyOn(f.registry,'getByName').mockReturnValue(undefined);
      if(reason==='replaced')vi.spyOn(f.registry,'getByName').mockReturnValue({...WordCountTool});
      if(reason==='hidden')vi.spyOn(f.registry,'getAll').mockReturnValue([]);
      expect(()=>requireUtilityInputReviewTool(objective,f.registry.getAll(),name=>f.registry.getByName(name))).toThrow(/explicitly reviewed utility is unavailable/);
      await expect(f.start()).rejects.toThrow(/explicitly reviewed utility is unavailable/);
      expect(f.messages).toHaveLength(0);expect(f.execute).not.toHaveBeenCalled();
    }
  });
  it('rejects a tool hidden at helper spawn before any provider request',async()=>{
    const f=fixture([json,action(),'4'],(event,registry)=>{
      if(event.type==='orchestrator_event'&&event.eventType==='sub_agent_spawned')
        vi.spyOn(registry,'getAll').mockReturnValue([]);
    });
    await expect(f.start()).rejects.toThrow(/No usable utility input review/);
    expect(f.messages).toHaveLength(0);expect(f.execute).not.toHaveBeenCalled();
  });
  it('rejects replacement of the named registry implementation before primary dispatch',async()=>{
    const f=fixture([json,action(),'4'],(event,registry)=>{
      if(event.type==='orchestrator_event'&&event.eventType==='sub_agent_completed')
        vi.spyOn(registry,'getByName').mockReturnValue({...WordCountTool,execute:vi.fn()});
    });
    await expect(f.start()).rejects.toThrow(/No usable utility input review/);
    expect(f.messages).toHaveLength(1);expect(f.execute).not.toHaveBeenCalled();
  });
  it('observes owner abort after helper completion without calling the primary',async()=>{
    const owner=new AbortController();
    const f=fixture([json,action(),'4'],event=>{
      if(event.type==='orchestrator_event'&&event.eventType==='sub_agent_completed')owner.abort();
    });
    await expect(f.start(owner.signal)).rejects.toThrow();
    expect(f.messages).toHaveLength(1);expect(f.execute).not.toHaveBeenCalled();
    expect(f.events.some(event=>event.type==='tool_call'||event.type==='final_answer')).toBe(false);
  });
});
