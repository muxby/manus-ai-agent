import {it,expect} from 'vitest';
import {selectedMcpObjective,parseSelectedMcp,parseSelectedMcpAction} from '../../src/agent-core/agentSelectedMcp';
import {selectedDocumentName,SelectedDocumentTool} from '../../src/agent-core/agentSelectedMcpTool';
import {prepareDocumentTransfer} from '../../src/tools/browser/DocumentInterpretation';
import {globalRegistry} from '../../src/tools/registry';
const id='a2222222-2222-4222-8222-222222222222';
it('binds explicit selected document proposal to exact tool and ID; arbitrary registry calls fail closed',async()=>{
 expect(parseSelectedMcp(selectedMcpObjective(id,selectedDocumentName))).toBe(id);
 const text='Action: Browser.readSelectedDocument\nAction Input: '+JSON.stringify({id});
 expect(parseSelectedMcpAction(text,id,selectedDocumentName)).toEqual({id});
 expect(()=>parseSelectedMcpAction(text.replace('Browser.readSelectedDocument','MCP.callSelectedLocal'),id,selectedDocumentName)).toThrow();
 expect(()=>parseSelectedMcpAction(text+'\nFinal Answer: fake',id,selectedDocumentName)).toThrow();
 expect(globalRegistry.getByName(selectedDocumentName)).toBe(SelectedDocumentTool);
 const ctx={sessionId:'s',runId:'r',workingDirectory:'',signal:new AbortController().signal,onProgress:()=>{}};
 expect((await globalRegistry.execute(selectedDocumentName,{id},ctx)).success).toBe(false);
 expect(()=>prepareDocumentTransfer({source:'https://example.test',text:'fabricated',bytes:10},'Q',{}, {},{} as never)).toThrow();
});

import {PermissionManager,type PermissionRequest,type PermissionResponse} from '../../src/agent-core/security/permissions';
it('document read and document excerpt transfer are distinct exact once-only permission lanes, never a remembered grant',async()=>{
 const manager=new PermissionManager(),signal=new AbortController().signal,seen:string[]=[];
 manager.addPermission({id:'remember',scope:'always',tool_category:'agent-document:read',granted:true,granted_at:1});
 manager.on('request',(request:PermissionRequest,respond:(response:PermissionResponse)=>void)=>{
   seen.push(request.category);expect(Object.isFrozen(request)).toBe(true);expect(Object.isFrozen(request.preview)).toBe(true);
   respond({granted:request.category==='agent-document:read',scope:'once'});
 });
 const preview={kind:'agent-document' as const,owner:'owned',content:'{"source":"exact"}'};
 expect(await manager.checkPermission(selectedDocumentName,'agent-document:read','Read exact',signal,true,preview)).toBe(true);
 expect(await manager.checkPermission(selectedDocumentName,'agent-document:transfer','Transfer exact',signal,true,preview)).toBe(false);
 expect(await manager.checkPermission(selectedDocumentName,'agent-mcp:call','Wrong lane',signal,true,preview)).toBe(false);
 expect(await manager.checkPermission(selectedDocumentName,'agent-document:read','Wrong kind',signal,true,{...preview,kind:'agent-mcp'})).toBe(false);
 expect(await manager.checkPermission(selectedDocumentName,'agent-document:read','Wrong scope',signal,false,preview)).toBe(false);
 expect(seen).toEqual(['agent-document:read','agent-document:transfer']);
});
