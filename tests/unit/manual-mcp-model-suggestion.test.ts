import {afterEach,describe,expect,it,vi} from 'vitest';
import {manualManifest,manualArgumentSuggestionSchema} from '../../src/agent-core/mcp/ManualToolContract';
import {discardMcpSuggestionReview,executeMcpSuggestion,mcpSuggestionPrimary,prepareMcpSuggestionReview,
  takeMcpSuggestionResult} from '../../src/agent-core/mcp/manualMcpModelSuggestion';

const model='qwen2.5:1.5b',origin='http://127.0.0.1:11434';
const config={provider:'ollama',model,maxTokens:2048,temperature:0.9};
const access={ollama:origin};
const manifest=(properties:Record<string,unknown>={label:{type:'string',maxLength:40,description:'PRIVATE_FIELD_DESCRIPTION'},
  count:{type:'integer',minimum:0,maximum:10},active:{type:'boolean'}},required=['label','count'])=>
  manualManifest('http://127.0.0.1:8765/private-path','2025-11-25',{name:'PRIVATE_SERVER',version:'PRIVATE_VERSION'},
    {tools:[{name:'PRIVATE_TOOL',title:'PRIVATE_TITLE',description:'PRIVATE_DESCRIPTION',
      annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},
      inputSchema:{type:'object',properties,required,additionalProperties:false}}]},'PRIVATE_TOOL');
const objective='Produce a label and count';
const prepare=(m=manifest())=>prepareMcpSuggestionReview(m,config,access,objective);
const goodArgs={label:'synthetic',count:4,active:true};
const catalog={models:[{name:model,model}]};
const goodReply={model,done:true,done_reason:'stop',message:{role:'assistant',content:JSON.stringify(goodArgs)}};
const response=(url:string,value:unknown,raw=false,status=200,headers:Record<string,string>={'Content-Type':'application/json'})=>{
  const result=new Response(raw?String(value):JSON.stringify(value),{status,headers});
  Object.defineProperty(result,'url',{value:url});return result;
};
const mockFetch=(tagData:unknown=catalog,answer:unknown=goodReply,rawAnswer=false)=>{
  const fetchMock=vi.fn(async(url:string,init?:RequestInit)=>{
    if(url===origin+'/api/tags')return response(url,tagData);
    if(url===origin+'/api/chat')return response(url,answer,rawAnswer);
    throw Error('unexpected fixture request');
  });vi.stubGlobal('fetch',fetchMock);return fetchMock;
};
const execute=(review=prepare(),signal=new AbortController().signal,owns=()=>true)=>executeMcpSuggestion(review,signal,owns);
afterEach(()=>vi.unstubAllGlobals());

describe('explicit local MCP argument suggestion',()=>{
  it('projects only module-validated bounded field structure and no private metadata',()=>{
    const call=mockFetch();
    const review=prepare();
    expect(call).not.toHaveBeenCalled();
    expect(review.catalogUrl).toBe(origin+'/api/tags');expect(review.chatUrl).toBe(origin+'/api/chat');
    expect(review.body).not.toMatch(/PRIVATE_|http|127\.0\.0\.1|history|credential/);
    const body=JSON.parse(review.body);
    expect(Object.keys(body)).toEqual(['model','messages','stream','format','options']);
    expect(body).toMatchObject({model,stream:false,options:{temperature:0,num_predict:512}});
    expect(body.messages.map((entry:{role:string})=>entry.role)).toEqual(['system','user']);
    const shape={type:'object',additionalProperties:false,properties:{active:{type:'boolean'},
      count:{type:'integer',minimum:0,maximum:10},label:{type:'string',minLength:0,maxLength:40}},required:['count','label']};
    expect(body.format).toEqual(shape);
    expect(JSON.parse(body.messages[1].content)).toEqual({objective,schema:shape});
    expect(()=>manualArgumentSuggestionSchema({...manifest()})).toThrow();
    expect(()=>prepare(manifest({label:{type:'number'}},['label']))).toThrow();
    expect(()=>prepare(manifest({label:{type:'string',enum:['PRIVATE_ENUM']}},['label']))).toThrow();
    expect(()=>prepareMcpSuggestionReview(manifest(),config,access,'x'.repeat(1025))).toThrow();
    expect(()=>prepareMcpSuggestionReview(manifest(),config,access,'bad\u202e')).toThrow();
    expect(()=>mcpSuggestionPrimary({...config,provider:'google'},access)).toThrow();
    expect(()=>mcpSuggestionPrimary({...config,model:'qwen:cloud'},access)).toThrow();
    expect(()=>mcpSuggestionPrimary(config,{ollama:'https://outside.example'})).toThrow();
    expect(()=>mcpSuggestionPrimary({...config,baseUrl:'http://localhost:1234'},{})).toThrow();
    expect(()=>mcpSuggestionPrimary({...config,maxTokens:0},access)).toThrow();
    expect(mcpSuggestionPrimary({...config,maxTokens:128.9},access).numPredict).toBe(128);
    expect(()=>mcpSuggestionPrimary(config,{})).toThrow();
    expect(()=>prepareMcpSuggestionReview(manifest(),config,access,'bad\u2028')).toThrow();
    expect(()=>prepareMcpSuggestionReview(manifest(),config,access,'bad\u2029')).toThrow();
    expect(()=>mcpSuggestionPrimary(config,{ollama:'http://127.0.0.1:11434/'})).toThrow();
    expect(call).not.toHaveBeenCalled();
  });

  it('makes exactly one local GET and one approved non-stream POST, with one-use validated result',async()=>{
    const fetchMock=mockFetch(),review=prepare();
    const result=await execute(review);
    expect(fetchMock.mock.calls.map(([url,init])=>[url,init?.method])).toEqual([[review.catalogUrl,'GET'],[review.chatUrl,'POST']]);
    for(const [,init] of fetchMock.mock.calls)expect(init).toMatchObject({credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',mode:'cors'});
    expect(fetchMock.mock.calls[0][1]?.body).toBeUndefined();
    expect(fetchMock.mock.calls[1][1]?.body).toBe(review.body);
    expect(result.argsJson).toBe(JSON.stringify({active:true,count:4,label:'synthetic'},null,2));
    expect(takeMcpSuggestionResult(review,{...result},()=>true)).toBeUndefined();
    expect(takeMcpSuggestionResult(review,result,()=>true)).toBe(result.argsJson);
    expect(takeMcpSuggestionResult(review,result,()=>true)).toBeUndefined();
    await expect(execute(review)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const denied=prepare();discardMcpSuggestionReview(denied);
    await expect(execute(denied)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    {models:[]},
    {models:[{name:model,remote_host:'https://outside.example'}]},
    {models:[{model,remote_model:'some proxy'}]},
    {models:[{name:model},{model}]},
    {models:[{name:model,model:'other:latest'}]},
    {models:[{name:'other:latest',model}]},
  ])('refuses unavailable, remote or ambiguous model catalog data before POST',async(value)=>{
    const fetchMock=mockFetch(value);
    await expect(execute()).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    'not-json','{"label":"a","label":"b","count":2}','{"label":"a"}','{"label":"a","count":2,"extra":true}',
    '{"label":"a","count":"2"}','{"label":"a","count":11}','{"label":"a","count":1.0}',
    '{"label":"bad\\u202e","count":2}','{"label":"bad\\u2028","count":2}','{"label":"bad\\u2029","count":2}','{"label":"bad\\u0000","count":2}',
    '{"label":"'+('x'.repeat(4100))+'","count":2}',
  ])('rejects invalid, duplicate, out-of-schema or hidden-control arguments',async(content)=>{
    const fetchMock=mockFetch(catalog,{...goodReply,message:{role:'assistant',content}});
    await expect(execute()).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it.each([
    {...goodReply,done:false},{...goodReply,done_reason:'length'},{...goodReply,model:'other:latest'},
    {...goodReply,message:{...goodReply.message,tool_calls:[]}},{...goodReply,message:{...goodReply.message,role:'tool'}},
    {...goodReply,tool_calls:[]},{...goodReply,message:{...goodReply.message,thinking:'extra'}},
  ])('rejects non-final, non-assistant, wrong model or tool-call envelope',async(value)=>{
    mockFetch(catalog,value);await expect(execute()).rejects.toThrow();
  });
  it('rejects ambiguous outer JSON and a wrong exact response URL without echoing raw data',async()=>{
    mockFetch(catalog,'{"model":"'+model+'","done":false,"done":true,"message":{"role":"assistant","content":"{}"}}',true);
    await expect(execute()).rejects.toThrow('invalid or unsupported response');
    const fetchMock=vi.fn(async(url:string)=>response(url+'/wrong',catalog));vi.stubGlobal('fetch',fetchMock);
    await expect(execute()).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('bounds response bodies and rejects non-JSON before any inference',async()=>{
    const fetchMock=vi.fn(async(url:string)=>response(url,'ignored',true,200,{'Content-Type':'text/plain'}));
    vi.stubGlobal('fetch',fetchMock);
    await expect(execute()).rejects.toThrow();expect(fetchMock).toHaveBeenCalledTimes(1);
    mockFetch(catalog,'x'.repeat(65_537),true);
    await expect(execute()).rejects.toThrow();
  });
  it('refuses stale owners at transport boundaries and promptly cancels a hung response',async()=>{
    let release!:(r:Response)=>void,owns=true;
    const hold=vi.fn(()=>new Promise<Response>(resolve=>{release=resolve;}));vi.stubGlobal('fetch',hold);
    const controller=new AbortController();
    const run=execute(prepare(),controller.signal,()=>owns);
    expect(hold).toHaveBeenCalledTimes(1);
    controller.abort();
    await expect(run).rejects.toThrow();
    release(response(origin+'/api/tags',catalog));await Promise.resolve();await Promise.resolve();
    expect(hold).toHaveBeenCalledTimes(1);
    const currentMock=vi.fn(async(url:string)=>{owns=false;return response(url,catalog);});
    vi.stubGlobal('fetch',currentMock);owns=true;
    await expect(execute(prepare(),new AbortController().signal,()=>owns)).rejects.toThrow();
    expect(currentMock).toHaveBeenCalledTimes(1);
    const valid=mockFetch(),review=prepare();owns=true;
    const result=await execute(review,new AbortController().signal,()=>owns);
    owns=false;expect(takeMcpSuggestionResult(review,result,()=>owns)).toBeUndefined();
    owns=true;expect(takeMcpSuggestionResult(review,result,()=>owns)).toBeUndefined();
    expect(valid).toHaveBeenCalledTimes(2);
  });
});
