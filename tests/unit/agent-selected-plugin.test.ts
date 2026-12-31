import {expect,it} from 'vitest';
import {LocalTextPluginSession,exampleTextPlugin,useTransferredPluginInput,isTransferredPluginInput} from '../../src/agent-core/plugins/LocalTextPlugin';
import {selectedMcpObjective,parseSelectedMcp,parseSelectedMcpAction} from '../../src/agent-core/agentSelectedMcp';
import {selectedPluginName,SelectedPluginTool} from '../../src/agent-core/agentSelectedMcpTool';
import {globalRegistry} from '../../src/tools/registry';
const id='a2222222-2222-4222-8222-222222222222';
it('transfers only an enabled recipe and current exact reviewed input, consumes selection once and rejects fabricated copies',()=>{
 const session=new LocalTextPluginSession(()=>true),recipe=session.review(exampleTextPlugin);session.enable(recipe);
 const source=session.prepare(recipe,' one\n\n two ');expect(()=>session.transfer({...source})).toThrow();
 const selected=session.transfer(source);expect(()=>session.run(source)).toThrow();
 expect(isTransferredPluginInput({...selected})).toBe(false);expect(()=>useTransferredPluginInput({...selected})).toThrow();
 session.clear();expect(useTransferredPluginInput(selected)).toBe('2');expect(()=>useTransferredPluginInput(selected)).toThrow();
});
it('requires an actual run receipt and rejects tool substitution even if a model quotes a valid opaque ID',async()=>{
 expect(parseSelectedMcp(selectedMcpObjective(id,selectedPluginName))).toBe(id);
 const msg='Action: Plugin.runSelectedRecipe\nAction Input: '+JSON.stringify({id});
 expect(parseSelectedMcpAction(msg,id,selectedPluginName)).toEqual({id});
 for(const other of ['Browser.readSelectedDocument','MCP.callSelectedLocal'])expect(()=>parseSelectedMcpAction(msg.replace(selectedPluginName,other),id,selectedPluginName)).toThrow();
 expect(globalRegistry.getByName(selectedPluginName)).toBe(SelectedPluginTool);
 const ctx={sessionId:'s',runId:'r',workingDirectory:'',signal:new AbortController().signal,onProgress:()=>{}};
 expect((await globalRegistry.execute(selectedPluginName,{id},ctx)).success).toBe(false);
});
