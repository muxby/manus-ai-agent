import {createHash} from 'node:crypto';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {sha256Text,textDigestBytes} from '../../src/lib/localTextDigest';
import {TextHashTool} from '../../src/tools/utilities';
import {ToolRegistry} from '../../src/tools/registry';
import {permissionManager,type PermissionRequest} from '../../src/agent-core/security/permissions';
import {auditService} from '../../src/agent-core/security/audit';
import type {ToolContext} from '../../src/tools/types';
const expected=(text:string)=>createHash('sha256').update(text,'utf8').digest('hex');
const ctx=():ToolContext=>({sessionId:'digest-fixture',workingDirectory:'',onProgress(){},signal:new AbortController().signal});
afterEach(()=>{
  permissionManager.removeAllListeners('request');
  for(const p of permissionManager.getPermissions())if(p.id==='digest-broad-fixture')permissionManager.revokePermission(p.id);
  vi.restoreAllMocks();vi.unstubAllGlobals();
});
describe('real local SHA-256 text digest',()=>{
  it.each([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc','ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['  Café 🍎\r\nاردو\n',expected('  Café 🍎\r\nاردو\n')],
    ['🍎'.repeat(1024),expected('🍎'.repeat(1024))],
  ])('matches independent SHA-256 vectors exactly',async(text,digest)=>{
    expect(await sha256Text(text)).toBe(digest);
    expect(await sha256Text(text,'sha256')).toMatch(/^[0-9a-f]{64}$/);
  });
  it('does not trim, normalize Unicode, normalize line endings or silently replace malformed text',async()=>{
    for(const [a,b] of [['a','a '],['é','e\u0301'],['line\n','line\r\n'],['','\0']]){
      expect(await sha256Text(a)).not.toBe(await sha256Text(b));
    }
    for(const invalid of ['\ud800','\udc00','🍎'.repeat(1025),'x'.repeat(4097),42]) {
      expect(()=>textDigestBytes(invalid)).toThrow(/valid Unicode text/);
      await expect(sha256Text(invalid)).rejects.toThrow(/valid Unicode text/);
    }
    for(const unsupported of ['md5','sha1','SHA-256',null])await expect(sha256Text('public text',unsupported)).rejects.toThrow(/Only SHA-256/);
  });
  it('fails without Web Crypto or if the cryptographic implementation fails; no invented digest',async()=>{
    vi.stubGlobal('crypto',{});
    await expect(sha256Text('abc')).rejects.toThrow(/unavailable.*no digest/);
    vi.stubGlobal('crypto',{subtle:{digest:vi.fn().mockRejectedValue(new Error('private internal error'))}});
    const result=await TextHashTool.execute({content:'abc'},ctx());
    expect(result).toMatchObject({success:false,output:null,error:'SHA-256 failed in this app context; no digest was produced.'});
  });
  it('uses a fresh exact consent snapshot and no raw input or digest in audit',async()=>{
    const registry=new ToolRegistry(), original='Synthetic public text\n🍎', mutable={content:original,algorithm:'sha256'};
    const audits=vi.spyOn(auditService,'writeLog').mockResolvedValue(undefined);
    const hashes=vi.spyOn(globalThis.crypto.subtle,'digest');
    const prompts:PermissionRequest[]=[];
    permissionManager.addPermission({id:'digest-broad-fixture',tool_category:'system:access',granted:true,scope:'always',granted_at:1});
    permissionManager.on('request',(request,respond)=>{
      prompts.push(request);expect(hashes).toHaveBeenCalledTimes(prompts.length-1);
      expect(request.onceOnly).toBe(true);
      expect(JSON.parse(request.preview!.content)).toEqual({content:original,algorithm:'sha256'});
      mutable.content='modified outside preview';
      respond({granted:true,scope:'always'});
    });
    for(let i=0;i<2;i++){
      mutable.content=original;
      expect(await registry.execute(TextHashTool.name,mutable,ctx())).toMatchObject({success:true,output:expected(original)});
    }
    expect(prompts).toHaveLength(2);expect(hashes).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(audits.mock.calls)).not.toContain('Synthetic public text');
    expect(JSON.stringify(audits.mock.calls)).not.toContain(expected(original));
  });
  it('rejects malformed proposals before consent and Deny never invokes digest',async()=>{
    const registry=new ToolRegistry(),hashes=vi.spyOn(globalThis.crypto.subtle,'digest');
    const grant=vi.spyOn(permissionManager,'checkPermission');
    const audit=vi.spyOn(auditService,'writeLog');
    for(const input of [{content:42},{content:'x',algorithm:'md5'},{content:'x',algorithm:'sha1'},{content:'abc',path:'/tmp/file'},
      {content:'🍎'.repeat(1025)},{content:'\ud800'},{content:'x',extra:true},{}]){
      expect(await registry.execute(TextHashTool.name,input,ctx())).toMatchObject({success:false,output:null});
    }
    expect(grant).not.toHaveBeenCalled();expect(audit).not.toHaveBeenCalled();expect(hashes).not.toHaveBeenCalled();
    permissionManager.on('request',(_request,respond)=>respond({granted:false,scope:'once'}));
    expect(await registry.execute(TextHashTool.name,{content:'ordinary data'},ctx())).toMatchObject({success:false,output:null,errorCode:'permission_denied'});
    expect(hashes).not.toHaveBeenCalled();
  });
  it('cancellation after local hashing starts returns no digest',async()=>{
    const registry=new ToolRegistry(),controller=new AbortController();
    permissionManager.on('request',(_request,respond)=>respond({granted:true,scope:'once'}));
    let finish!: (buffer:ArrayBuffer)=>void;
    const digest=vi.spyOn(globalThis.crypto.subtle,'digest').mockImplementation(()=>new Promise<ArrayBuffer>(resolve=>{finish=resolve;}));
    const pending=registry.execute(TextHashTool.name,{content:'public data'},{...ctx(),signal:controller.signal});
    await vi.waitFor(()=>expect(digest).toHaveBeenCalledTimes(1));
    controller.abort();finish(new ArrayBuffer(32));
    expect(await pending).toMatchObject({success:false,output:null});
  });
});
