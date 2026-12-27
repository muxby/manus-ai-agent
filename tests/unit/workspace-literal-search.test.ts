import { afterEach, describe, expect, it, vi } from 'vitest';
import { FindWorkspaceLiteralLinesTool, getWorkspace, prepareWorkspaceLiteralSearch,
  revokeWorkspace, selectWorkspace, workspaceLiteralSearchCurrent, readApprovedWorkspaceLiteralLines, requestWorkspaceLiteralSearchConsent, retireWorkspaceLiteralSearch, type WorkspaceLiteralSearch } from '../../src/tools/workspace';
import { globalRegistry } from '../../src/tools/registry';
import { permissionManager, type PermissionRequest } from '../../src/agent-core/security/permissions';
import { auditService } from '../../src/agent-core/security/audit';
import type { ToolContext, WorkspaceDestination } from '../../src/agent-core/types';

const owner='literal-search-fixture', runId='literal-search-run', local:WorkspaceDestination={
  provider:'ollama',model:'qwen2.5:1.5b',endpoint:'http://127.0.0.1:11434',
};
const args={path:'sample.txt',literal:'NEEDLE'};
const tool=FindWorkspaceLiteralLinesTool.name;
const context=(extra:Partial<ToolContext>={}):ToolContext=>({
  sessionId:owner,runId,signal:new AbortController().signal,workingDirectory:'',onProgress(){},
  workspaceDestination:()=>local,...extra,
});
function picked(path:string,text:string|ArrayBuffer){
  const file=new File([text],path.split('/').at(-1)!,{type:'text/plain'});
  Object.defineProperty(file,'webkitRelativePath',{value:'fixture/'+path});
  return file;
}
function rawBuffer(text:string){
  const encoded=new TextEncoder().encode(text), raw=new ArrayBuffer(encoded.byteLength);
  new Uint8Array(raw).set(encoded);return raw;
}
function held<T>(){let release!:(value:T)=>void;const promise=new Promise<T>(resolve=>{release=resolve;});return {promise,release};}
function consent(granted=true,scope:'once'|'always'|'session'='once'){
  const prompts:PermissionRequest[]=[];
  permissionManager.on('request',(request,respond)=>{prompts.push(request);respond({granted,scope});});
  return prompts;
}
afterEach(()=>{
  permissionManager.removeAllListeners('request');revokeWorkspace(owner);revokeWorkspace('other');
  for(const grant of permissionManager.getPermissions())if(grant.tool_category==='workspace:find-literal-lines')permissionManager.revokePermission(grant.id);
  vi.restoreAllMocks();
});

describe('bounded selected workspace literal line search',()=>{
  it('registers the real narrow tool but not legacy shell search or direct read authority',async()=>{
    expect(globalRegistry.getByName(tool)).toBe(FindWorkspaceLiteralLinesTool);
    expect(globalRegistry.getByName('FileSystem.searchFiles')).toBeUndefined();
    const file=picked('sample.txt','NEEDLE private-line'),read=vi.spyOn(file,'arrayBuffer');
    selectWorkspace(owner,[file]);const prompts=consent();
    expect(await FindWorkspaceLiteralLinesTool.execute(args,context())).toMatchObject({success:false,output:null});
    expect(prompts).toEqual([]);expect(read).not.toHaveBeenCalled();
  });
  it('reads once after exact fresh consent and returns matching line positions only, preserving case and CR/LF boundaries',async()=>{
    const text='OUTSIDE_ONE\r\nNEEDLE RAW_LINE_SECRET_1\rneedle RAW_LINE_SECRET_2\nNEEDLE NEEDLE RAW_LINE_SECRET_3\r\nend\n';
    const file=picked('sample.txt',text),neighbor=picked('other.txt','NEEDLE UNREAD_NEIGHBOR_SECRET');
    const read=vi.spyOn(file,'arrayBuffer'),other=vi.spyOn(neighbor,'arrayBuffer');
    let raw=rawBuffer(text);read.mockImplementation(async()=>raw);
    selectWorkspace(owner,[file,neighbor]);
    const prompts:PermissionRequest[]=[];
    permissionManager.on('request',(request,respond)=>{
      expect(read).toHaveBeenCalledTimes(prompts.length);
      expect(other).not.toHaveBeenCalled();prompts.push(request);
      expect(request.onceOnly).toBe(true);expect(request.toolName).toBe(tool);
      expect(request.actionDescription).toContain('ollama/qwen2.5:1.5b');
      expect(request.actionDescription).toContain('http://127.0.0.1:11434');
      expect(request.actionDescription).toContain('not file line contents');
      expect(request.actionDescription).toContain('The loopback Ollama service may forward requests.');
      expect(JSON.parse(request.preview!.content)).toEqual({...args,recipient:local});
      expect(JSON.stringify(request)).not.toMatch(/RAW_LINE_SECRET|UNREAD_NEIGHBOR_SECRET/);
      respond({granted:true,scope:'once'});
    });
    for(let i=0;i<2;i++){
      raw=rawBuffer(text);
      const proposed={...args},pending=globalRegistry.execute(tool,proposed,context());
      proposed.path='other.txt';proposed.literal='OTHER';
      const result=await pending;
      expect(result).toMatchObject({success:true,output:{path:'sample.txt',matchingLines:[2,4],count:2}});
      expect(Object.keys(result.output as object).sort()).toEqual(['count','matchingLines','path']);
      expect(JSON.stringify(result)).not.toMatch(/RAW_LINE_SECRET|UNREAD_NEIGHBOR_SECRET|NEEDLE/);
      expect(new Uint8Array(raw).every(value=>value===0)).toBe(true);
    }
    expect(read).toHaveBeenCalledTimes(2);expect(other).not.toHaveBeenCalled();expect(prompts).toHaveLength(2);
  });
  it.each([{granted:false,scope:'once'},{granted:true,scope:'session'},{granted:true,scope:'always'}] as const)(
    'denies a nonaffirmative or non-once permission (%j) without touching file bytes',async decision=>{
      const file=picked('sample.txt','NEEDLE'),read=vi.spyOn(file,'arrayBuffer');selectWorkspace(owner,[file]);
      const prompts=consent(decision.granted,decision.scope);
      expect(await globalRegistry.execute(tool,args,context())).toMatchObject({success:false,output:null,errorCode:'permission_denied'});
      expect(prompts).toHaveLength(1);expect(prompts[0].onceOnly).toBe(true);expect(read).not.toHaveBeenCalled();
    });
  it('freezes the exact literal request/preview and fails closed on a tampering listener, even after an earlier affirmative callback',async()=>{
    const file=picked('sample.txt','NEEDLE'),read=vi.spyOn(file,'arrayBuffer');selectWorkspace(owner,[file]);
    let first=0,tamper=0;
    permissionManager.on('request',(request,respond)=>{
      first++;expect(Object.isFrozen(request)).toBe(true);expect(Object.isFrozen(request.preview)).toBe(true);
      expect(request.preview?.kind).toBe('workspace-literal-search');
      expect(request.preview).toMatchObject({owner,content:JSON.stringify({...args,recipient:local},null,2)});
      respond({granted:true,scope:'once'});
    });
    permissionManager.on('request',request=>{
      tamper++;Object.assign(request.preview!,{content:'different displayed file/literal'});
    });
    expect(await globalRegistry.execute(tool,args,context())).toMatchObject({success:false,output:null,errorCode:'permission_denied'});
    expect(first).toBe(1);expect(tamper).toBe(1);expect(read).not.toHaveBeenCalled();
  });
  it('rejects malformed, ambiguous, overlong, private-task and nonlocal proposals before prompting',async()=>{
    const file=picked('sample.txt','NEEDLE'),read=vi.spyOn(file,'arrayBuffer');selectWorkspace(owner,[file]);const prompts=consent();
    let getter=0;
    const hostile=Object.defineProperty({...args},'literal',{enumerable:true,get(){getter++;return args.literal;}});
    for(const bad of [null,[],{},hostile,{...args,extra:true},{...args,[Symbol('extra')]:true},
      {...args,path:'/sample.txt'},{...args,path:'../sample.txt'},{...args,path:'missing.txt'},
      {...args,literal:''},{...args,literal:'  '},{...args,literal:'a\nb'},{...args,literal:'a\r'},
      {...args,literal:'a\0b'},{...args,literal:'a\u202Eb'},{...args,literal:'\uD800'},
      {...args,literal:'x'.repeat(129)},{...args,literal:'界'.repeat(100)}]){
      expect(await globalRegistry.execute(tool,bad,context())).toMatchObject({success:false,output:null});
    }
    for(const badContext of [
      context({sessionId:'other'}),context({runId:undefined}),context({attachmentTaskId:'attached'}),
      context({memoryNoteTaskId:'note'}),context({workspaceDestination:()=>({...local,endpoint:'https://example.invalid'})}),
      context({workspaceDestination:()=>({...local,model:'local:duplicate'})}),
      context({workspaceDestination:()=>({provider:'openai',model:'fixture',endpoint:'https://example.invalid'})}),
      context({workspaceDestination:()=>({...local,model:'fixture\u202e'})}),
    ]){
      expect(await globalRegistry.execute(tool,args,badContext)).toMatchObject({success:false,output:null});
    }
    expect(getter).toBe(0);expect(prompts).toEqual([]);expect(read).not.toHaveBeenCalled();
  });
  it('refuses a retired prepared input rather than reminting a same-named replacement',async()=>{
    const old=picked('sample.txt','NEEDLE old'),replacement=picked('sample.txt','NEEDLE replacement');
    const oldRead=vi.spyOn(old,'arrayBuffer'),newRead=vi.spyOn(replacement,'arrayBuffer');
    selectWorkspace(owner,[old]);const ctx=context(),receipt=prepareWorkspaceLiteralSearch(args,ctx)!;
    expect(workspaceLiteralSearchCurrent(receipt,ctx)).toBe(true);
    selectWorkspace(owner,[replacement]);const prompts=consent();
    expect(workspaceLiteralSearchCurrent(receipt,ctx)).toBe(false);
    expect(await globalRegistry.execute(tool,receipt.input,ctx)).toMatchObject({success:false,output:null});
    expect(prompts).toEqual([]);expect(oldRead).not.toHaveBeenCalled();expect(newRead).not.toHaveBeenCalled();
  });
  it('consumes one exact prepared input once, even if the caller tries it again',async()=>{
    const file=picked('sample.txt','NEEDLE'),read=vi.spyOn(file,'arrayBuffer');
    selectWorkspace(owner,[file]);const ctx=context(),receipt=prepareWorkspaceLiteralSearch(args,ctx)!;
    const prompts=consent();
    // Preparation itself carries no read authority, even via the internal
    // function. The normal registry opens the actual one-time consent.
    expect(await readApprovedWorkspaceLiteralLines(receipt,ctx)).toMatchObject({success:false,output:null});
    expect(read).not.toHaveBeenCalled();expect(prompts).toEqual([]);
    expect(await globalRegistry.execute(tool,receipt.input,ctx)).toMatchObject({success:true,output:{matchingLines:[1],count:1}});
    expect(await globalRegistry.execute(tool,receipt.input,ctx)).toMatchObject({success:false,output:null});
    expect(prompts).toHaveLength(1);expect(read).toHaveBeenCalledOnce();
  });
  it('holds one pending exact consent and refuses a reentrant prompt or read before its actual settlement',async()=>{
    const file=picked('sample.txt','NEEDLE'),read=vi.spyOn(file,'arrayBuffer');
    selectWorkspace(owner,[file]);const ctx=context(),receipt=prepareWorkspaceLiteralSearch(args,ctx)!;
    const responses:Array<(value:{granted:boolean;scope:'once'})=>void>=[];
    permissionManager.on('request',(_request,respond)=>responses.push(respond));
    const pending=requestWorkspaceLiteralSearchConsent(receipt,ctx);
    expect(responses).toHaveLength(1);
    expect(await requestWorkspaceLiteralSearchConsent(receipt,ctx)).toBe(false);
    expect(await readApprovedWorkspaceLiteralLines(receipt,ctx)).toMatchObject({success:false,output:null});
    expect(read).not.toHaveBeenCalled();
    responses[0]({granted:true,scope:'once'});expect(await pending).toBe(true);
    expect(await readApprovedWorkspaceLiteralLines(receipt,ctx)).toMatchObject({success:true,output:{matchingLines:[1],count:1}});
    expect(await readApprovedWorkspaceLiteralLines(receipt,ctx)).toMatchObject({success:false,output:null});
    expect(await requestWorkspaceLiteralSearchConsent(receipt,ctx)).toBe(false);
    expect(read).toHaveBeenCalledOnce();expect(responses).toHaveLength(1);
  });
  it('refuses the final pre-read guard when its recipient callback retires the same receipt without changing any other scope',async()=>{
    const file=picked('sample.txt','NEEDLE'),actualRead=vi.fn(async()=>rawBuffer('NEEDLE'));
    let armed=false,receipt:WorkspaceLiteralSearch;
    const ctx=context({workspaceDestination:()=>{
      if(armed){armed=false;retireWorkspaceLiteralSearch(receipt);}
      return local;
    }});
    selectWorkspace(owner,[file]);receipt=prepareWorkspaceLiteralSearch(args,ctx)!;consent();
    expect(await requestWorkspaceLiteralSearchConsent(receipt,ctx)).toBe(true);
    // The actual read getter arms the callback only after earlier exact
    // approval/current guards; grant, File, run and recipient remain equal.
    Object.defineProperty(file,'arrayBuffer',{configurable:true,get(){armed=true;return actualRead;}});
    expect(await readApprovedWorkspaceLiteralLines(receipt,ctx)).toMatchObject({success:false,output:null});
    expect(actualRead).not.toHaveBeenCalled();expect(workspaceLiteralSearchCurrent(receipt,ctx)).toBe(false);
    expect(await requestWorkspaceLiteralSearchConsent(receipt,ctx)).toBe(false);
  });
  it('rechecks reentrant metadata before consent and a reentrant read getter before the one actual read',async()=>{
    const selected=picked('sample.txt','NEEDLE'),size=selected.size,read=vi.spyOn(selected,'arrayBuffer');
    selectWorkspace(owner,[selected]);const prompts=consent();
    Object.defineProperty(selected,'size',{configurable:true,get(){revokeWorkspace(owner);return size;}});
    expect(await globalRegistry.execute(tool,args,context())).toMatchObject({success:false,output:null});
    expect(prompts).toEqual([]);expect(read).not.toHaveBeenCalled();
    const fresh=picked('sample.txt','NEEDLE'),actualRead=vi.fn(async()=>rawBuffer('NEEDLE'));
    selectWorkspace(owner,[fresh]);
    Object.defineProperty(fresh,'arrayBuffer',{configurable:true,get(){revokeWorkspace(owner);return actualRead;}});
    expect(await globalRegistry.execute(tool,args,context())).toMatchObject({success:false,output:null});
    expect(prompts).toHaveLength(1);expect(actualRead).not.toHaveBeenCalled();
  });
  it.each(['grant','recipient','run','signal'] as const)('rejects %s change during one-time consent, with zero file reads',async change=>{
    const file=picked('sample.txt','NEEDLE original'),replacement=picked('sample.txt','NEEDLE replacement');
    const read=vi.spyOn(file,'arrayBuffer'),other=vi.spyOn(replacement,'arrayBuffer'),abort=new AbortController();
    let target=local;const ctx=context({signal:abort.signal,workspaceDestination:()=>target});
    selectWorkspace(owner,[file]);
    permissionManager.on('request',(_request,respond)=>{
      if(change==='grant')selectWorkspace(owner,[replacement]);
      if(change==='recipient')target={...local,model:'changed'};
      if(change==='run')ctx.runId='different-run';
      if(change==='signal')abort.abort();
      respond({granted:true,scope:'once'});
    });
    expect(await globalRegistry.execute(tool,args,ctx)).toMatchObject({success:false,output:null});
    expect(read).not.toHaveBeenCalled();expect(other).not.toHaveBeenCalled();
  });
  it('suppresses a late canceled local read and releases its bounded buffer',async()=>{
    const text='NEEDLE local private',file=picked('sample.txt',text),pending=held<ArrayBuffer>();
    const read=vi.spyOn(file,'arrayBuffer').mockReturnValue(pending.promise),raw=rawBuffer(text);
    selectWorkspace(owner,[file]);consent();
    const result=globalRegistry.execute(tool,args,context());
    await vi.waitFor(()=>expect(read).toHaveBeenCalledOnce());
    revokeWorkspace(owner);pending.release(raw);
    expect(await result).toMatchObject({success:false,output:null});
    expect(new Uint8Array(raw).every(value=>value===0)).toBe(true);
  });
  it('does not deliver a valid result after file ownership changes during final audit',async()=>{
    const file=picked('sample.txt','NEEDLE'),replacement=picked('sample.txt','NEEDLE replaced'),read=vi.spyOn(file,'arrayBuffer');
    selectWorkspace(owner,[file]);consent();const gate=held<void>();
    const audit=vi.spyOn(auditService,'writeLog').mockImplementation(async entry=>{
      if(entry.event_type==='tool_execution_end')await gate.promise;
      return Object.freeze({...entry,id:crypto.randomUUID(),timestamp:Date.now()});
    });
    const result=globalRegistry.execute(tool,args,context());
    await vi.waitFor(()=>expect(audit).toHaveBeenCalledTimes(2));
    // Synthetic same-grant map mutation tests the exact File check, not a
    // new product path for replacing a selected File.
    (getWorkspace(owner)!.files as Map<string,File>).set('sample.txt',replacement);
    gate.release();expect(await result).toMatchObject({success:false,output:null});expect(read).toHaveBeenCalledOnce();
  });
  it('handles exact Unicode, genuine zero matches, 64 boundaries and overflow without partial results',async()=>{
    const prompts=consent();
    const execute=async(text:string,literal:string)=>{
      selectWorkspace(owner,[picked('sample.txt',text)]);
      return globalRegistry.execute(tool,{path:'sample.txt',literal},context());
    };
    expect(await execute('é\r\ne\u0301\rÉ\néé\n','é')).toMatchObject({success:true,output:{path:'sample.txt',matchingLines:[1,4],count:2}});
    expect(await execute('','needle')).toMatchObject({success:true,output:{matchingLines:[],count:0}});
    expect(await execute('needle\n','NEEDLE')).toMatchObject({success:true,output:{matchingLines:[],count:0}});
    const boundary=await execute(Array.from({length:64},()=>args.literal).join('\n'),args.literal);
    expect(boundary).toMatchObject({success:true,output:{matchingLines:Array.from({length:64},(_,i)=>i+1),count:64}});
    expect(await execute(Array.from({length:65},()=>args.literal).join('\n'),args.literal)).toMatchObject({success:false,output:null,error:expect.stringContaining('No partial')});
    expect(prompts).toHaveLength(5);
  });
  it('rejects invalid UTF-8, NUL, mismatched read size and oversized selections without exposing details',async()=>{
    const invalid=new ArrayBuffer(2);new Uint8Array(invalid).set([0xff,0x00]);
    const prompts=consent();
    for(const text of [invalid,'NEEDLE\0secret']){
      selectWorkspace(owner,[picked('sample.txt',text)]);
      expect(await globalRegistry.execute(tool,args,context())).toMatchObject({success:false,output:null});
    }
    const mismatch=picked('sample.txt','NEEDLE');
    const raw=rawBuffer('NEEDLE private unexpected bytes');vi.spyOn(mismatch,'arrayBuffer').mockResolvedValue(raw);
    selectWorkspace(owner,[mismatch]);
    expect(await globalRegistry.execute(tool,args,context())).toMatchObject({success:false,output:null});
    expect(new Uint8Array(raw).every(value=>value===0)).toBe(true);
    const huge=picked('sample.txt','a'.repeat(65537)),hugeRead=vi.spyOn(huge,'arrayBuffer');
    selectWorkspace(owner,[huge,picked('other.txt','eligible')]);
    expect(await globalRegistry.execute(tool,args,context())).toMatchObject({success:false,output:null});
    expect(prompts).toHaveLength(3);expect(hugeRead).not.toHaveBeenCalled();
  });
});
