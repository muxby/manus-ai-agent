import {afterEach,describe,expect,it,vi} from 'vitest';
import {prepareFlatSchema,validateFlatJsonSchema} from '../../src/lib/localFlatJsonSchema';
import {JsonSchemaValidateTool} from '../../src/tools/utilities';
import {ToolRegistry} from '../../src/tools/registry';
import {permissionManager,type PermissionRequest} from '../../src/agent-core/security/permissions';
import {auditService} from '../../src/agent-core/security/audit';
import type {ToolContext} from '../../src/tools/types';

const schema={
  '$schema':'https://json-schema.org/draft/2020-12/schema',type:'object',additionalProperties:false,
  properties:{name:{type:'string',minLength:2,maxLength:4},age:{type:'integer',minimum:1,maximum:99},
    active:{type:'boolean'},badge:{type:'string',enum:['blue','green']},nothing:{type:'null'}},
  required:['name','age','active','nothing'],
};
const schemaStr=JSON.stringify(schema),dataStr=JSON.stringify({name:'🍎é',age:21,active:false,badge:'green',nothing:null});
const ctx:ToolContext={sessionId:'flat-schema-fixture',workingDirectory:'',onProgress(){},signal:new AbortController().signal};
afterEach(()=>{permissionManager.removeAllListeners('request');vi.restoreAllMocks();vi.unstubAllGlobals();});
describe('local restricted flat JSON Schema',()=>{
  it('validates actual property types, required fields, enum and bounds with precise Unicode code points',()=>{
    expect(validateFlatJsonSchema(schemaStr,dataStr)).toEqual({valid:true,issues:[]});
    expect(validateFlatJsonSchema(schemaStr,JSON.stringify({name:'abcde',age:0,active:'false',badge:'other',secret_extra:'PRIVATE_VALUE'}))).toEqual({
      valid:false,issues:[{code:'unexpected-property'},{field:'name',code:'max-length'},{field:'age',code:'minimum'},{field:'active',code:'wrong-type'},{field:'badge',code:'enum'},{field:'nothing',code:'missing-required'}]
    });
    expect(validateFlatJsonSchema(schemaStr,'[]')).toEqual({valid:false,issues:[{code:'root-type'}]});
    expect(validateFlatJsonSchema(schemaStr,JSON.stringify({name:'x',age:100,active:true,nothing:{}}))).toEqual({
      valid:false,issues:[{field:'name',code:'min-length'},{field:'age',code:'maximum'},{field:'nothing',code:'wrong-type'}]
    });
  });
  it('handles quotes, escapes, delimiters and whitespace without interpreting text values',()=>{
    const s=JSON.stringify({type:'object',additionalProperties:false,properties:{literal:{type:'string'}},required:['literal']});
    for(const value of ['"escaped \\ quote"','{x,y:[false]}','hello\nworld','https://remote.invalid/schema', '🍎']){
      expect(validateFlatJsonSchema(s,JSON.stringify({literal:value}))).toEqual({valid:true,issues:[]});
    }
  });
  it.each([
    {...schema,$ref:'https://external.invalid/a'},
    {...schema,$schema:'https://external.invalid/a'},
    {...schema,additionalProperties:true},
    {...schema,additionalProperties:undefined},
    {...schema,properties:{nested:{type:'object',properties:{a:{type:'string'}}}}},
    {...schema,properties:{name:{type:'string',pattern:'(a+)+$'}}},
    {...schema,properties:{age:{type:'number'}}},
    {...schema,properties:{name:{type:'string',minLength:4,maxLength:2}}},
    {...schema,properties:{age:{type:'integer',maximum:0,minimum:2}}},
    {...schema,properties:{flag:{type:'boolean',enum:[true,'true']}}},
    {...schema,properties:{flag:{type:'boolean',minLength:1}}},
    {...schema,required:['nonexistent']},
    {...schema,required:['name','name']},
  ])('rejects unsupported or malformed schema without silently relaxing constraints',s=>{
    expect(()=>prepareFlatSchema(JSON.stringify(s))).toThrow(/Unsupported flat schema/);
  });
  it.each([
    '{"name":"a","name":"b"}','{"name":"a","n\\u0061me":"b"}','{"__proto__":{"polluted":true}}',
    '{"constructor":1}','{"age":9007199254740992}','{"age":1.00000000000000000001}','{"age":1e0}',
    '{"name":"\\ud800"}','{"name":','['.repeat(10)+'0'+']'.repeat(10),'{"name":"'+ '🍎'.repeat(1025)+'"}'
  ])('rejects ambiguous syntax, duplicate keys, unsafe numbers or oversized/deep input',data=>{
    expect(()=>validateFlatJsonSchema(schemaStr,data)).toThrow();
  });
  it('requires the one-time exact schema and data preview, preserves correct argument order and audits no raw input',async()=>{
    const registry=new ToolRegistry(),input={schemaStr,dataStr};
    const prompts:PermissionRequest[]=[];
    const audits=vi.spyOn(auditService,'writeLog').mockResolvedValue(undefined);
    permissionManager.on('request',(request,respond)=>{
      prompts.push(request);expect(request.onceOnly).toBe(true);
      expect(JSON.parse(request.preview!.content)).toEqual({schemaStr,dataStr});
      input.schemaStr='malformed after preview';input.dataStr='malformed after preview';
      respond({granted:true,scope:'always'});
    });
    for(let i=0;i<2;i++){
      Object.assign(input,{schemaStr,dataStr});
      expect(await registry.execute(JsonSchemaValidateTool.name,input,ctx)).toMatchObject({success:true,output:{valid:true,issues:[]}});
    }
    expect(prompts).toHaveLength(2);
    expect(JSON.stringify(audits.mock.calls)).not.toContain('green');
    expect(JSON.stringify(audits.mock.calls)).not.toContain('additionalProperties');
  });
  it('denies unsupported schema before prompting; user denial never executes validation',async()=>{
    const registry=new ToolRegistry(),grant=vi.spyOn(permissionManager,'checkPermission'),execute=vi.spyOn(JsonSchemaValidateTool,'execute');
    expect(await registry.execute(JsonSchemaValidateTool.name,{schemaStr:JSON.stringify({...schema,$ref:'https://external.invalid/a'}),dataStr},ctx)).toMatchObject({success:false,output:null});
    expect(await registry.execute(JsonSchemaValidateTool.name,{schemaStr,dataStr:'🍎'.repeat(1025)},ctx)).toMatchObject({success:false,output:null});
    expect(grant).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
    permissionManager.on('request',(_request,respond)=>respond({granted:false,scope:'once'}));
    expect(await registry.execute(JsonSchemaValidateTool.name,{schemaStr,dataStr},ctx)).toMatchObject({success:false,output:null,errorCode:'permission_denied'});
    expect(execute).not.toHaveBeenCalled();
  });
  it('honestly reports supported invalid data vs malformed data after approval',async()=>{
    const registry=new ToolRegistry();
    permissionManager.on('request',(_request,respond)=>respond({granted:true,scope:'once'}));
    expect(await registry.execute(JsonSchemaValidateTool.name,{schemaStr,dataStr:'{}'},ctx)).toMatchObject({success:true,output:{valid:false}});
    expect(await registry.execute(JsonSchemaValidateTool.name,{schemaStr,dataStr:'{"private malformed data":'},ctx)).toMatchObject({success:false,output:null,error:'Expected bounded, unambiguous JSON with unique object keys and literal safe integers.'});
  });
});
