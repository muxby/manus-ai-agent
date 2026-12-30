import {describe,expect,it,vi} from 'vitest';
import {selectedMcpObjective,handoffSelectedMcp,parseSelectedMcp,parseSelectedMcpAction,selectedMcpQuestion,requestsSelectedMcp,selectedMcpUnavailable} from '../../src/agent-core/agentSelectedMcp';
import {validMcpResultSummaryQuestion} from '../../src/agent-core/mcp/selectedSummaryQuestion';
import type {ManualProposal} from '../../src/agent-core/mcp/ManualToolContract';
import {SelectedMcpTool} from '../../src/agent-core/agentSelectedMcpTool';
import {globalRegistry} from '../../src/tools/registry';
import {PermissionManager,type PermissionRequest,type PermissionResponse} from '../../src/agent-core/security/permissions';

const id='a2222222-2222-4222-8222-222222222222';
describe('explicit selected local MCP task',()=>{
  it('round trips only the exact typed opaque reference, not a server/tool/argument request',()=>{
    const command=selectedMcpObjective(id);
    expect(parseSelectedMcp(command)).toBe(id);
    expect(parseSelectedMcp(command.replace('Use','RUN'))).toBe(id);
    expect(parseSelectedMcp('Quoted example: '+command)).toBeUndefined();
    expect(requestsSelectedMcp(command)).toBe(true);
    for(const text of [command+' more',command.replace('MCP.callSelectedLocal','mcp.callSelectedLocal'),command.replace(id,'http://127.0.0.1:11111/mcp'),command.replace(id,id.toUpperCase())])
      expect(()=>parseSelectedMcp(text)).toThrow(selectedMcpUnavailable);
    expect(selectedMcpQuestion('Explain this result')).toBe(true);
    expect(selectedMcpQuestion('test\u202e')).toBe(false);
    expect(selectedMcpQuestion('🍎'.repeat(257))).toBe(false);
  });
  it('rejects unsupported post-call summary questions before reading a source, staging or contacting either transport',()=>{
    const source=vi.fn(()=>{throw Error('Source must not be read');});
    const proposal=new Proxy({} as ManualProposal,{get(){throw Error('Proposal must not be read');}});
    const fetch=vi.spyOn(globalThis,'fetch').mockImplementation(async()=>{throw Error('Network must not run');});
    try{
      for(const question of ['line\rbreak','\r','question\u202e','question\x0b','é'.repeat(513)]){
        expect(validMcpResultSummaryQuestion(question)).toBe(false);
        expect(selectedMcpQuestion(question)).toBe(false);
        expect(()=>handoffSelectedMcp(proposal,question,new AbortController().signal,source)).toThrow(/supported plain question/);
      }
      expect(validMcpResultSummaryQuestion('line 1\nline 2')).toBe(true);
      expect(selectedMcpQuestion('line 1\nline 2')).toBe(true);
      expect(source).not.toHaveBeenCalled();expect(fetch).not.toHaveBeenCalled();
    }finally{fetch.mockRestore();}
  });
  it('accepts only the exact one-action proposal and rejects duplicate, substituted and fabricated inputs',()=>{
    const action='Action: MCP.callSelectedLocal\nAction Input: ';
    expect(parseSelectedMcpAction(action+JSON.stringify({id}),id)).toEqual({id});
    for(const reply of ['Final Answer: called',action+JSON.stringify({id:id.replace('a','b')}),
      action+'{"id":"'+id+'","id":"'+id+'"}',action+JSON.stringify({id,endpoint:'http://127.0.0.1:2222'}),action+JSON.stringify({id})+'\nFinal Answer: fake'])
      expect(()=>parseSelectedMcpAction(reply,id)).toThrow();
  });
  it('registers one fixed tool descriptor and rejects direct registry execution without an actual task receipt',async()=>{
    expect(globalRegistry.getByName('MCP.callSelectedLocal')).toBe(SelectedMcpTool);
    const ctx={sessionId:'test',runId:'test-run',workingDirectory:'',signal:new AbortController().signal,onProgress:()=>{}};
    expect((await SelectedMcpTool.execute({id},ctx)).success).toBe(false);
    expect((await globalRegistry.execute('MCP.callSelectedLocal',{id},ctx)).success).toBe(false);
    expect(globalRegistry.getByName('MCP.unknownTool')).toBeUndefined();
    expect(globalRegistry.getByName('MCP.callSelectedLocal')?.requiresConfirmation).toBe(true);
  });
  it('enforces separate one-use exact call and transfer lanes despite remembered broad approval',async()=>{
    const manager=new PermissionManager(),signal=new AbortController().signal;
    manager.addPermission({id:'remembered',scope:'always',tool_category:'agent-mcp:call',granted:true,granted_at:1});
    const seen=vi.fn((req:PermissionRequest,response:(response:PermissionResponse)=>void)=>{
      expect(Object.isFrozen(req)).toBe(true);expect(Object.isFrozen(req.preview)).toBe(true);
      response({granted:true,scope:'once'});
    });
    manager.on('request',seen);
    const preview={kind:'agent-mcp' as const,owner:'session',content:'{"endpoint":"127.0.0.1"}'};
    expect(await manager.checkPermission('MCP.callSelectedLocal','agent-mcp:call','Review',signal,false,preview)).toBe(false);
    expect(await manager.checkPermission('MCP.callSelectedLocal','agent-mcp:arbitrary','Review',signal,true,preview)).toBe(false);
    expect(await manager.checkPermission('Utility.wordCount','agent-mcp:call','Review',signal,true,preview)).toBe(false);
    expect(await manager.checkPermission('MCP.callSelectedLocal','agent-mcp:call','Review',signal,true,{...preview,kind:'agent-document'})).toBe(false);
    expect(await manager.checkPermission('MCP.callSelectedLocal','agent-mcp:transfer','Review',signal,true,{...preview,content:''})).toBe(false);
    expect(seen).not.toHaveBeenCalled();
    expect(await manager.checkPermission('MCP.callSelectedLocal','agent-mcp:call','Review',signal,true,preview)).toBe(true);
    expect(await manager.checkPermission('MCP.callSelectedLocal','agent-mcp:transfer','Review',signal,true,preview)).toBe(true);
    expect(seen.mock.calls.map(call=>call[0].category)).toEqual(['agent-mcp:call','agent-mcp:transfer']);
  });
});
