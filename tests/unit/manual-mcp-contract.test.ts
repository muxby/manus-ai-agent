import { afterEach, expect, it, vi } from 'vitest';
import { manualManifest, manualMCPEndpoint, prepareManualProposal, stillSameManualContract, type ManualManifest } from '../../src/agent-core/mcp/ManualToolContract';

afterEach(()=>vi.restoreAllMocks());
const endpoint='http://127.0.0.1:8765/mcp', version='2025-11-25';
const serverInfo={name:'Local test fixture',version:'1'};
const annotations={readOnlyHint:true,destructiveHint:false,openWorldHint:false,idempotentHint:true};
const schema={
  type:'object',additionalProperties:false,required:['text','count'],
  properties:{
    text:{type:'string',minLength:1,maxLength:16},
    count:{type:'integer',minimum:0,maximum:10},
    optional:{type:'boolean'},
    color:{type:'string',enum:['red','blue']},
  },
};
const tool=(overrides:Record<string,unknown>={})=>({name:'count_chars',description:'Count text',inputSchema:schema,annotations,...overrides});
const manifest=(overrides:Record<string,unknown>={})=>manualManifest(endpoint,version,serverInfo,{tools:[tool(overrides)]},'count_chars');
const valid={text:'abc',count:3};

it.each([
 'https://127.0.0.1:8765/mcp','http://localhost:8765/mcp','http://127.1:8765/mcp','http://2130706433:8765/mcp',
 'http://127.0.0.1/mcp','http://127.0.0.1:80/mcp','http://127.0.0.1:65536/mcp',
 'http://127.0.0.1:08765/mcp','http://127.0.0.1:8765','http://128.0.0.1:8765/mcp',
 'http://127.0.0.1:8765/mcp\n','http://@127.0.0.1:8765/mcp','http://user:pw@127.0.0.1:8765/mcp',
 'http://127.0.0.1:8765/mcp?','http://127.0.0.1:8765/mcp#','http://127.0.0.1:8765/../mcp',
 'http://127.0.0.1:8765/a/./mcp','http://127.0.0.1:8765/%2e%2e/mcp','http://127.0.0.1:8765//mcp',
 'http://127.0.0.1:8765/\\remote','http://[::ffff:127.0.0.1]:8765/mcp',
 'http://[::1]:8765/mcp ','http://127.0.0.1:8765/mcp?x=1','file:///mcp',
])('fails closed on noncanonical execution endpoint %s', (url)=>{
  const network=vi.spyOn(globalThis,'fetch');
  expect(()=>manualMCPEndpoint(url)).toThrow();
  expect(network).not.toHaveBeenCalled();
});

it('accepts literal IPv4/IPv6 loopback, explicit port and exact clean path',()=>{
  for (const url of [endpoint,'http://[::1]:8765/mcp','http://127.0.0.1:1024/','http://127.0.0.1:65535/mcp/v1/'])
    expect(manualMCPEndpoint(url)).toBe(url);
});

it.each([
 {annotations:undefined},{annotations:{}},{annotations:{readOnlyHint:true}},
 {annotations:{...annotations,destructiveHint:true}},
 {annotations:{...annotations,openWorldHint:true}},
 {annotations:{...annotations,readOnlyHint:false}},
 {annotations:{...annotations,idempotentHint:'false'}},
 {execution:{taskSupport:'optional'}},{outputSchema:{type:'object'}},{icons:[{src:'https://fixture.invalid'}]},
])('inspect only on unknown, mutating, or unsupported output/effect contract %#',(overrides)=>{
  expect(()=>manifest(overrides)).toThrow();
});

it.each([
 null, {type:'array'}, {type:'object',additionalProperties:true}, {type:'object',properties:null},
 {type:'object',required:null},{type:'object',properties:{x:{type:'string'}},required:['z']},
 {type:'object',$schema:'https://fixture.invalid/schema'},
 {type:'object',properties:{x:{$ref:'https://fixture.invalid/schema'}}},
 {type:'object',properties:{x:{type:'string',pattern:'(a+)+$'}}},
 {type:'object',properties:{x:{type:'string',default:'auto'}}},
 {type:'object',properties:{x:{type:['string','null']}}},
 {type:'object',properties:{x:{type:'object'}}},
 {type:'object',properties:{x:{type:'boolean',minimum:0}}},
 {type:'object',properties:{x:{type:'integer',minimum:0.5}}},
 {type:'object',properties:{x:{type:'number',maximum:Infinity}}},
 {type:'object',properties:{x:{type:'string',maxLength:1025}}},
 {type:'object',properties:{x:{type:'string',minLength:3,maxLength:2}}},
 {type:'object',properties:{x:{type:'string',enum:[3]}}},
 {type:'object',properties:{x:{type:'string',enum:['a','a']}}},
 {type:'object',properties:{x:{type:'string',maxLength:1,enum:['abc']}}},
 {type:'object',properties:{x:{type:'string'}},required:['x','x']},
 {type:'object',properties:Object.fromEntries(Array.from({length:17},(_,i)=>['a'+i,{type:'string'}]))},
 JSON.parse('{"type":"object","properties":{"__proto__":{"type":"string"}}}'),
 {type:'object',properties:{constructor:{type:'string'}}},
 {type:'object',properties:{'b\u202e':{type:'string'}}},
])('rejects unsupported schema %# rather than guessing',(inputSchema)=>{
  expect(()=>manifest({inputSchema})).toThrow();
});

it('bounds raw manifests, rejects duplicate/missing/paginated tools, invalid identity and unsupported protocol',()=>{
  expect(()=>manualManifest(endpoint,version,serverInfo,{tools:[tool(),tool()]},'count_chars')).toThrow();
  expect(()=>manualManifest(endpoint,version,serverInfo,{tools:[tool()],nextCursor:'another'},'count_chars')).toThrow();
  expect(()=>manualManifest(endpoint,version,serverInfo,{tools:[tool()]},'unknown')).toThrow();
  expect(()=>manualManifest(endpoint,'2029-01-01',serverInfo,{tools:[tool()]},'count_chars')).toThrow();
  expect(()=>manualManifest(endpoint,version,{name:'spoof\u202e',version:'1'},{tools:[tool()]},'count_chars')).toThrow();
  expect(()=>manifest({description:'x'.repeat(9000)})).toThrow();
  expect(()=>manifest({description:'x'.repeat(1025)})).toThrow();
  const get=vi.fn();
  expect(()=>manifest({inputSchema:Object.defineProperty({},'type',{get,enumerable:true})})).toThrow();
  expect(get).not.toHaveBeenCalled();
  const array=[tool()];Object.defineProperty(array,'0',{get,enumerable:true});
  expect(()=>manualManifest(endpoint,version,serverInfo,{tools:array},'count_chars')).toThrow();
  expect(get).not.toHaveBeenCalled();
});

it.each([
  null,[],{text:'abc'},{text:3,count:3},{text:'',count:3},{text:'🪐'.repeat(17),count:3},
  {text:'a',count:1.2},{text:'a',count:-1},{text:'a',count:11},{text:'a',count:NaN},
  {text:'a',count:'3'},{text:'a',count:3,color:'purple'},{text:'a',count:3,optional:'false'},
  {text:'a',count:3,unexpected:true},{text:'\ud800',count:1},
  JSON.parse('{"text":"x","count":1,"__proto__":{}}'),
])('rejects invalid or extra proposed parameters before preview %#', (value)=>{
  expect(()=>prepareManualProposal(manifest(),value)).toThrow();
});

it('permits closed empty object, never synthesizes optional arguments',()=>{
  const m=manifest({inputSchema:{type:'object',additionalProperties:false}});
  expect(prepareManualProposal(m,{}).params).toEqual({name:'count_chars',arguments:{}});
  expect(()=>prepareManualProposal(m,{x:1})).toThrow();
  expect(prepareManualProposal(manifest(),valid).params.arguments).toEqual(valid);
});

it('freezes exact user-entered values in canonical payload and escaped complete preview',()=>{
  const m=manifest();
  const input={text:'🪐\n\u202e',count:3,color:'blue',optional:false};
  const expected={...input};
  const proposal=prepareManualProposal(m,input);
  input.text='changed';input.count=0;
  expect(proposal.params.arguments).toEqual(expected);
  expect(JSON.parse(proposal.jsonPreview)).toEqual(proposal.params);
  expect(proposal.jsonPreview).not.toContain('\u202e');
  expect(Object.isFrozen(m)).toBe(true);expect(Object.isFrozen(m.fields)).toBe(true);
  for (const f of m.fields) {expect(Object.isFrozen(f)).toBe(true);if(f.enum) expect(Object.isFrozen(f.enum)).toBe(true);}
  expect(Object.isFrozen(proposal)).toBe(true);expect(Object.isFrozen(proposal.params.arguments)).toBe(true);
  expect(stillSameManualContract(proposal,manifest())).toBe(true);
  expect(()=>prepareManualProposal({...m} as ManualManifest,valid)).toThrow();
});

it('bounded aggregate payload fails rather than truncating preview or adding fields',()=>{
  const many=Object.fromEntries(Array.from({length:5},(_,i)=>['f'+i,{type:'string'}]));
  const m=manifest({inputSchema:{type:'object',properties:many}});
  expect(()=>prepareManualProposal(m,Object.fromEntries(Object.keys(many).map(k=>[k,'x'.repeat(1000)])))).toThrow();
});

it('every relevant fresh contract change invalidates the prior proposal',()=>{
  const proposal=prepareManualProposal(manifest(),valid);
  for(const changed of [
    manifest({description:'Changed function description'}),
    manifest({annotations:{...annotations,idempotentHint:false}}),
    manifest({inputSchema:{...schema,required:['count']}}),
    manualManifest('http://127.0.0.1:8766/mcp',version,serverInfo,{tools:[tool()]},'count_chars'),
    manualManifest(endpoint,'2025-06-18',serverInfo,{tools:[tool()]},'count_chars'),
    manualManifest(endpoint,version,{...serverInfo,version:'2'},{tools:[tool()]},'count_chars'),
  ]) expect(stillSameManualContract(proposal,changed)).toBe(false);
  const reorder=manualManifest(endpoint,version,serverInfo,{tools:[tool({inputSchema:{
    properties:Object.fromEntries(Object.entries(schema.properties).reverse()),required:schema.required,type:'object',additionalProperties:false,
  }})]},'count_chars');
  expect(stillSameManualContract(proposal,reorder)).toBe(true);
  expect(stillSameManualContract({...proposal},manifest())).toBe(false);
});
