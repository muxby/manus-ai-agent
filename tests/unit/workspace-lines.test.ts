import {afterEach,describe,expect,it,vi} from 'vitest';
import {ReadWorkspaceLinesTool,selectWorkspace,revokeWorkspace} from '../../src/tools/workspace';
import {globalRegistry} from '../../src/tools/registry';
import {permissionManager,type PermissionRequest} from '../../src/agent-core/security/permissions';
import {auditService} from '../../src/agent-core/security/audit';
import type {ToolContext} from '../../src/tools/types';
const local={provider:'ollama',model:'qwen2.5:1.5b',endpoint:'http://127.0.0.1:11434'};
const ctx=(id='lines',target=()=>local):ToolContext=>({sessionId:id,signal:new AbortController().signal,workingDirectory:'',onProgress(){},workspaceDestination:target});
function file(path:string,text:string|Uint8Array){
  const f=new Blob([text as BlobPart]) as unknown as File;
  Object.defineProperties(f,{name:{value:path.split('/').pop()},webkitRelativePath:{value:'fixture/'+path}});
  return f;
}
const args={path:'sample.txt',startLine:2,endLine:3};
afterEach(()=>{permissionManager.removeAllListeners('request');revokeWorkspace('lines');revokeWorkspace('other');vi.restoreAllMocks();
  for(const p of permissionManager.getPermissions())if(p.tool_category==='workspace:read-lines')permissionManager.revokePermission(p.id);
});
function approve(granted=true){
  const prompts:PermissionRequest[]=[];
  permissionManager.on('request',(request,respond)=>{prompts.push(request);respond({granted,scope:'once'});});
  return prompts;
}
describe('exact scoped local workspace line reads',()=>{
  it('reads the authorized relative file only after a fresh exact preview; handles CR/LF/CRLF and Unicode',async()=>{
    const f=file('sample.txt','first\r\n  Café 🍎\rثالث\nlast\n'),read=vi.spyOn(f,'arrayBuffer');
    selectWorkspace('lines',[f,file('other.txt','unrelated')]);
    const prompts:PermissionRequest[]=[];
    permissionManager.on('request',(request,respond)=>{
      prompts.push(request);expect(read).toHaveBeenCalledTimes(prompts.length-1);
      expect(request.onceOnly).toBe(true);expect(request.actionDescription).toContain('ollama/qwen2.5:1.5b (http://127.0.0.1:11434)');
      expect(request.actionDescription).toContain('The loopback Ollama service may forward requests.');
      expect(request.actionDescription).toContain('Manus does not independently verify where inference runs.');
      expect(request.actionDescription).not.toContain('Café');
      expect(JSON.parse(request.preview!.content)).toEqual(args);
      respond({granted:true,scope:'once'}); // one-time means no remembered grant
    });
    for(let i=0;i<2;i++) {
      const mutable={...args};
      const result=globalRegistry.execute(ReadWorkspaceLinesTool.name,mutable,ctx());
      mutable.startLine=1;mutable.endLine=1;
      expect(await result).toMatchObject({success:true,output:{path:'sample.txt',startLine:2,endLine:3,lines:[{line:2,text:'  Café 🍎'},{line:3,text:'ثالث'}]}});
    }
    expect(prompts).toHaveLength(2);
  });
  it.each(['always','session'] as const)('a malformed %s scope never grants selected workspace line bytes',async scope=>{
    const f=file('sample.txt','one\ntwo\nthree'),read=vi.spyOn(f,'arrayBuffer');
    selectWorkspace('lines',[f]);
    const prompt=vi.fn((_req,respond)=>respond({granted:true,scope}));
    permissionManager.on('request',prompt);
    expect(await globalRegistry.execute(ReadWorkspaceLinesTool.name,args,ctx())).toMatchObject({success:false,output:null,errorCode:'permission_denied'});
    expect(prompt).toHaveBeenCalledOnce();expect(read).not.toHaveBeenCalled();
  });
  it('denies without reading and rejects direct execution, other session, arbitrary paths, unsafe recipient and invalid ranges',async()=>{
    const f=file('sample.txt','one\ntwo\nthree'),read=vi.spyOn(f,'arrayBuffer');
    selectWorkspace('lines',[f]);
    const prompts=approve(false);
    expect(await globalRegistry.execute(ReadWorkspaceLinesTool.name,args,ctx())).toMatchObject({success:false,output:null,errorCode:'permission_denied'});
    expect(await ReadWorkspaceLinesTool.execute(args,ctx())).toMatchObject({success:false,output:null});
    for(const bad of [{...args,path:'../sample.txt'},{...args,path:'/sample.txt'},{...args,path:'missing.txt'},
      {...args,startLine:0},{...args,endLine:1},{...args,endLine:102},{...args,startLine:1.5},{...args,extra:true}]){
      expect(await globalRegistry.execute(ReadWorkspaceLinesTool.name,bad,ctx())).toMatchObject({success:false,output:null});
    }
    for(const context of [ctx('other'),ctx('lines',()=>({...local,provider:'openai',endpoint:'https://remote.invalid/v1'})),ctx('lines',()=>({...local,endpoint:'http://remote.invalid:11434'}))]){
      expect(await globalRegistry.execute(ReadWorkspaceLinesTool.name,args,context)).toMatchObject({success:false,output:null});
    }
    expect(prompts).toHaveLength(1);expect(read).not.toHaveBeenCalled();
  });
  it('rejects invalid UTF-8, empty or excessive line ranges and over-budget output without partial success',async()=>{
    selectWorkspace('lines',[file('sample.txt','a\n'+ '🍎'.repeat(2000)+'\n'),file('invalid.txt',new Uint8Array([255])),file('empty.txt','')]);
    approve();
    for(const bad of [{path:'sample.txt',startLine:2,endLine:2},{path:'sample.txt',startLine:3,endLine:3},
      {path:'invalid.txt',startLine:1,endLine:1},{path:'empty.txt',startLine:1,endLine:1}]){
      expect(await globalRegistry.execute(ReadWorkspaceLinesTool.name,bad,ctx())).toMatchObject({success:false,output:null});
    }
  });
  it('revocation or recipient change while approval is pending prevents the File read',async()=>{
    const f=file('sample.txt','one\ntwo\nthree'),read=vi.spyOn(f,'arrayBuffer');
    selectWorkspace('lines',[f]);let target=local;
    permissionManager.on('request',(_request,respond)=>{
      target={...local,model:'changed'};respond({granted:true,scope:'once'});
    });
    expect(await globalRegistry.execute(ReadWorkspaceLinesTool.name,args,ctx('lines',()=>target))).toMatchObject({success:false,output:null});
    expect(read).not.toHaveBeenCalled();
    permissionManager.removeAllListeners('request');
    permissionManager.on('request',(_request,respond)=>{revokeWorkspace('lines');respond({granted:true,scope:'once'});});
    expect(await globalRegistry.execute(ReadWorkspaceLinesTool.name,args,ctx())).toMatchObject({success:false,output:null});
    expect(read).not.toHaveBeenCalled();
  });
  it('does not deliver already read lines when workspace changes during final audit write',async()=>{
    selectWorkspace('lines',[file('sample.txt','one\nPRIVATE\nthree')]);approve();
    let release!:()=>void;
    const audit=vi.spyOn(auditService,'writeLog').mockImplementation(async entry=>{
      if(entry.event_type==='tool_execution_end')await new Promise<void>(r=>{release=r;});
      return Object.freeze({...entry,id:crypto.randomUUID(),timestamp:Date.now()});
    });
    const pending=globalRegistry.execute(ReadWorkspaceLinesTool.name,args,ctx());
    await vi.waitFor(()=>expect(audit).toHaveBeenCalledTimes(2));
    revokeWorkspace('lines');release();
    expect(await pending).toMatchObject({success:false,output:null});
  });
});
