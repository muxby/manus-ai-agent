import {describe,expect,it,vi} from 'vitest';
import {PermissionManager,type PermissionResponse,type PermissionRequest} from '../../src/agent-core/security/permissions';

const category='private:exact-once-fixture';
const check=(m:PermissionManager,signal?:AbortSignal,onceOnly=true)=>m.checkPermission('SyntheticFixture.read',category,'Review the exact local fixture',signal,onceOnly);
const asResponse=(v:unknown)=>v as PermissionResponse;

describe('exact one-time permission response boundary',()=>{
  it.each(['always','session'] as const)('does not interpret malformed %s scope as an exact once grant',async scope=>{
    const m=new PermissionManager();
    m.once('request',(_req:PermissionRequest,reply:(r:PermissionResponse)=>void)=>reply({granted:true,scope}));
    await expect(check(m)).resolves.toBe(false);
    expect(m.getPermissions().filter(p=>p.tool_category===category)).toEqual([]);
    await expect(check(m)).resolves.toBe(false);
  });
});

describe('malformed structural consent is never a grant or a hanging prompt',()=>{
  it.each([
    null,undefined,[],{granted:'true',scope:'once'},{granted:1,scope:'once'},
    {granted:true,scope:'Once'},{granted:true},{scope:'once'},
    {granted:true,scope:'once',extra:true},Object.assign(Object.create({granted:true}),{scope:'once'}),
    Object.defineProperty({scope:'once'},'granted',{value:true,enumerable:false}),
  ])('rejects an invalid exact-once response shape (case %#)',async response=>{
    const m=new PermissionManager();
    m.once('request',(_req,reply)=>{reply(asResponse(response));reply({granted:true,scope:'once'});});
    await expect(check(m)).resolves.toBe(false);
    expect(m.getPermissions().filter(p=>p.tool_category===category)).toEqual([]);
  });
  it.each([true,false])('never invokes response accessors in onceOnly=%s',async onceOnly=>{
    const m=new PermissionManager(),getGranted=vi.fn(()=>true),getScope=vi.fn(()=>onceOnly?'once':'always');
    const value=Object.defineProperties({},{
      granted:{enumerable:true,get:getGranted},scope:{enumerable:true,get:getScope},
    });
    let reply!:(r:PermissionResponse)=>void;
    m.once('request',(_req,respond)=>{reply=respond;});
    const pending=check(m,undefined,onceOnly);
    expect(()=>reply(asResponse(value))).not.toThrow();
    await expect(pending).resolves.toBe(false);
    expect(getGranted).not.toHaveBeenCalled();expect(getScope).not.toHaveBeenCalled();
    expect(m.getPermissions().filter(p=>p.tool_category===category)).toEqual([]);
  });
  it.each([true,false])('async structural trap exceptions fail closed in onceOnly=%s',async onceOnly=>{
    const m=new PermissionManager();
    let reply!:(r:PermissionResponse)=>void;
    m.once('request',(_req,respond)=>{reply=respond;});
    const pending=check(m,undefined,onceOnly);
    const invalid=new Proxy({granted:true,scope:'once'},{
      getOwnPropertyDescriptor(){throw Error('synthetic malformed descriptor');}
    });
    expect(()=>reply(asResponse(invalid))).not.toThrow();
    reply({granted:true,scope:'once'});
    await expect(pending).resolves.toBe(false);
    expect(m.getPermissions().filter(p=>p.tool_category===category)).toEqual([]);
  });
  it.each([true,false])('nested structural callback cannot convert first response into a grant (onceOnly=%s)',async onceOnly=>{
    const m=new PermissionManager();let reply!:(r:PermissionResponse)=>void;let nested=0;
    m.once('request',(_req,respond)=>{reply=respond;});
    const pending=check(m,undefined,onceOnly);
    const attempted=new Proxy({granted:true,scope:onceOnly?'once':'session'},{
      getOwnPropertyDescriptor(target,key){
        if(key==='granted'){nested++;reply({granted:true,scope:'once'});}
        return Reflect.getOwnPropertyDescriptor(target,key);
      }
    });
    reply(asResponse(attempted));expect(nested).toBe(1);
    await expect(pending).resolves.toBe(false);
    expect(m.getPermissions().filter(p=>p.tool_category===category)).toEqual([]);
  });
  it('an abort during response inspection wins and no late once reply can resume',async()=>{
    const m=new PermissionManager(),controller=new AbortController();
    let reply!:(r:PermissionResponse)=>void;
    m.once('request',(_req,respond)=>{reply=respond;});
    const pending=check(m,controller.signal);
    reply(asResponse(new Proxy({granted:true,scope:'once'},{
      getOwnPropertyDescriptor(target,key){
        controller.abort();return Reflect.getOwnPropertyDescriptor(target,key);
      },
    })));
    reply({granted:true,scope:'once'});
    await expect(pending).resolves.toBe(false);
    expect(m.getPermissions().filter(p=>p.tool_category===category)).toEqual([]);
  });
  it('accepts exact own-data Allow once, snapshots before later mutation, and always reprompts',async()=>{
    const m=new PermissionManager();
    const actual:PermissionResponse={granted:true,scope:'once'};
    const replyOnce=vi.fn((_req:PermissionRequest,reply:(r:PermissionResponse)=>void)=>{
      reply(actual);actual.granted=false;actual.scope='always';reply({granted:true,scope:'always'});
    });
    m.once('request',replyOnce);
    await expect(check(m)).resolves.toBe(true);
    expect(m.getPermissions().filter(p=>p.tool_category===category)).toEqual([]);
    const nullPrototype=Object.freeze(Object.assign(Object.create(null),{granted:true,scope:'once'}));
    m.once('request',(_req,reply)=>reply(nullPrototype));
    await expect(check(m)).resolves.toBe(true);
    await expect(check(m)).resolves.toBe(false);
    expect(replyOnce).toHaveBeenCalledOnce();
  });
  it('existing saved ordinary grant cannot bypass or upgrade an exact once prompt',async()=>{
    const m=new PermissionManager();
    m.addPermission({id:'synthetic-broad',tool_category:category,granted:true,scope:'always',granted_at:1});
    const wrong=vi.fn((_req:PermissionRequest,reply:(r:PermissionResponse)=>void)=>reply({granted:true,scope:'always'}));
    m.once('request',wrong);
    await expect(check(m)).resolves.toBe(false);expect(wrong).toHaveBeenCalledOnce();
    expect(m.getPermissions().filter(p=>p.tool_category===category)).toHaveLength(1);
    await expect(check(m,undefined,false)).resolves.toBe(true);
    m.once('request',(_req,reply)=>reply({granted:true,scope:'once'}));
    await expect(check(m)).resolves.toBe(true);
    await expect(check(m)).resolves.toBe(false);
  });
});
