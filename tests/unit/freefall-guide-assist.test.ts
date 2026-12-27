import {afterEach,describe,expect,it,vi} from 'vitest';
import {parseFreefallTargetGuide,prepareGuideTargets} from '../../src/agent-core/mcp/freefallTargetGuide';
import {prepareFreefallSuggestionReview,executeFreefallSuggestion,takeFreefallSuggestion,discardFreefallSuggestion} from '../../src/agent-core/mcp/manualMcpModelSuggestion';

const origin='http://127.0.0.1:11984',model='qwen2.5:1.5b';
const config={provider:'ollama',model,maxTokens:2048},access={ollama:origin};
const points=[{label:'First',point:{x:45,y:64}},{label:'Second',point:{x:77,y:32}}];
const response=(url:string,value:unknown)=>{
  const r=new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
  Object.defineProperty(r,'url',{value:url});return r;
};
const mock=(content:string,tag:unknown={name:model,model})=>{
  const f=vi.fn(async(url:string)=>{
    if(url===origin+'/api/tags')return response(url,{models:[tag]});
    if(url===origin+'/api/chat')return response(url,{model,done:true,done_reason:'stop',message:{role:'assistant',content}});
    throw Error('unexpected');
  });
  vi.stubGlobal('fetch',f);return f;
};
const prepare=()=>prepareFreefallSuggestionReview(points,320,180,config,access,'Mark First then click Second');
const signal=()=>new AbortController().signal;
afterEach(()=>vi.unstubAllGlobals());

describe('reviewed Freefall model guide target subset',()=>{
  it('accepts only valid labels, points and strict upstream-style element IDs',()=>{
    expect(parseFreefallTargetGuide('focus #1\nclick #2',points,320,180)).toEqual([
      {verb:'move',x:45,y:64},{verb:'click',x:77,y:32}]);
    for(const bad of ['move 45 64','click #3','click #01','click #1 x2','rightclick #1','press #1',
      'focus #0','click #1\nopen Calculator','click #1\n','click #1\u2028','CLICK #1','click #1,','type #1 "x"',
      Array(7).fill('click #1').join('\n')]){
      expect(parseFreefallTargetGuide(bad,points,320,180),bad).toBeNull();
    }
    expect(prepareGuideTargets([...points,{label:'first',point:{x:1,y:2}}],320,180)).toBeNull();
    expect(prepareGuideTargets([...points,{label:'Third',point:{x:45,y:64}}],320,180)).toBeNull();
    expect(prepareGuideTargets([{label:'A\u202e',point:{x:2,y:4}}],320,180)).toBeNull();
    expect(prepareGuideTargets([{label:'Outside',point:{x:320,y:4}}],320,180)).toBeNull();
  });
  it('reviews exact text only and consumes both receipts once',async()=>{
    const f=mock('{"guide":"focus #1\\nclick #2"}');
    const review=prepare();
    expect(f).not.toHaveBeenCalled();
    const body=JSON.parse(review.body);
    expect(Object.keys(body)).toEqual(['model','messages','stream','format','options']);
    expect(JSON.parse(body.messages[1].content)).toEqual({objective:'Mark First then click Second',
      targets:[{id:'#1',label:'First'},{id:'#2',label:'Second'}]});
    expect(body.options.num_predict).toBe(256);
    expect(body.stream).toBe(false);
    const result=await executeFreefallSuggestion(review,signal(),()=>true);
    expect(f.mock.calls.map(c=>c[0])).toEqual([origin+'/api/tags',origin+'/api/chat']);
    await expect(executeFreefallSuggestion(review,signal(),()=>true)).rejects.toThrow();
    expect(takeFreefallSuggestion(review,result,()=>true)).toBe('move 45 64\nclick 77 32');
    expect(takeFreefallSuggestion(review,result,()=>true)).toBeUndefined();
  });
  it('does not POST after a pending catalog loses its exact owner',async()=>{
    let resolve!: (r:Response)=>void;
    let owner=true;
    const call=vi.fn(async(url:string)=>{
      if(url===origin+'/api/tags')return new Promise<Response>(r=>{resolve=r;});
      throw Error('no POST allowed');
    });
    vi.stubGlobal('fetch',call);
    const promise=executeFreefallSuggestion(prepare(),signal(),()=>owner);
    expect(call).toHaveBeenCalledTimes(1);
    owner=false;
    resolve(response(origin+'/api/tags',{models:[{name:model,model}]}));
    await expect(promise).rejects.toThrow();
    expect(call).toHaveBeenCalledTimes(1);
  });
  it('fails closed on proxy, stale, forged result and unrecognized plans',async()=>{
    for(const bad of ['{"guide":"click #3"}','{"guide":"click 45 64"}','{"guide":"click #1","guide":"click #2"}',
      '{"guide":"click #1","commands":[]}','{"guide":"click #1 right"}','non-JSON text']){
      const f=mock(bad);
      await expect(executeFreefallSuggestion(prepare(),signal(),()=>true)).rejects.toThrow();
      expect(f).toHaveBeenCalledTimes(2);
    }
    const remote=mock('{"guide":"click #1"}',{name:model,remote_host:'https://outside.invalid'});
    await expect(executeFreefallSuggestion(prepare(),signal(),()=>true)).rejects.toThrow();
    expect(remote).toHaveBeenCalledTimes(1);
    const m=mock('{"guide":"click #1"}');
    const cancelled=prepare();discardFreefallSuggestion(cancelled);
    await expect(executeFreefallSuggestion(cancelled,signal(),()=>true)).rejects.toThrow();
    expect(m).not.toHaveBeenCalled();
    const review=prepare();
    await expect(executeFreefallSuggestion(review,signal(),()=>false)).rejects.toThrow();
    expect(m).not.toHaveBeenCalled();
    expect(takeFreefallSuggestion(review,{lines:'click #1',preview:'click 45 64'},()=>true)).toBeUndefined();
  });
});
