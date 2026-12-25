import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {permissionManager,type PermissionRequest,type PermissionResponse} from '../../src/agent-core/security/permissions';
import {auditService} from '../../src/agent-core/security/audit';
import {globalRegistry} from '../../src/tools/registry';
import {getWorkflowTextTool,prepareWorkflowTextInput,MAX_WORKFLOW_INPUT} from '../../src/tools/workflowTextTools';
import {startTextWorkflow,stopTextWorkflow,canStopTextWorkflow,validateTextWorkflow,previewTextWorkflow,MAX_WORKFLOW_STEPS} from '../../src/components/workflows/textWorkflow';
import {type WorkflowGraph,type WorkflowNodeKind,parseDraft,serializeDraft} from '../../src/components/workflows/workflowDraft';
import {readWorkflowTransfer,writeWorkflowTransfer} from '../../src/components/workflows/workflowTransfer';
import {preparePresetInsertion,presetInsertionAnchors} from '../../src/components/workflows/workflowPresetInsertion';
import {inspectNamedSubworkflow,prepareNamedSubworkflow} from '../../src/components/workflows/workflowSubworkflowConfiguration';
import {readSubworkflow} from '../../src/components/workflows/workflowSubworkflow';
import {WorkflowReviewTextPreview} from '../../src/components/layout/WorkflowReviewTextPreview';
import {filePermissionPreview} from '../../src/components/layout/filePermissionPreview';

const toolName='Workflow.reviewText';
const marker='SYNTHETIC_REVIEW_PRIVATE_CANARY';
const original='  '+marker+'\r\n漢字  🌿\n second line  ';
const listeners:Array<(req:PermissionRequest,reply:(res:PermissionResponse)=>void)=>void>=[];
const grants:string[]=[];
function onRequest(handler:typeof listeners[number]){listeners.push(handler);permissionManager.on('request',handler);}
afterEach(()=>{for(const listener of listeners.splice(0))permissionManager.off('request',listener);
  for(const id of grants.splice(0))permissionManager.revokePermission(id);vi.restoreAllMocks();vi.unstubAllGlobals();});
function chain(...kinds:WorkflowNodeKind[]):WorkflowGraph{
  const nodes=(['UserMessage',...kinds] as WorkflowNodeKind[]).map((type,i)=>({id:'n'+i,type,position:{x:100,y:i*90},data:{label:type}}));
  return {nodes,edges:nodes.slice(1).map((n,i)=>({id:'e'+i,source:nodes[i].id,target:n.id}))};
}
const allow=(reply:(res:PermissionResponse)=>void)=>reply({granted:true,scope:'once'});
const context=()=>({sessionId:'local-text-workflow',workingDirectory:'',signal:new AbortController().signal,onProgress:()=>{}});
function expectReview(req:PermissionRequest,text:string){
  expect(req.toolName).toBe(toolName);expect(req.onceOnly).toBe(true);expect(req.category).toBe('workflow:review-text');
  expect(req.preview).toEqual({kind:'workflow-review',content:text});expect(Object.isFrozen(req.preview)).toBe(true);
  expect(req.actionDescription).toContain('unchanged only after your approval');expect(req.actionDescription).toContain('No text is sent to a model.');
  expect(req.actionDescription).not.toContain(marker);
}

describe('explicit local Review checkpoint',()=>{
  it('is one planned operation, saved/exported as visible node data only; invalid graph still refuses',()=>{
    const graph=chain('ReviewText','ToolCall');
    expect(validateTextWorkflow(graph)).toBeNull();expect(previewTextWorkflow(graph)).toEqual(['Review text','Word count']);
    expect(parseDraft(serializeDraft(graph))?.nodes.map(n=>n.type)).toEqual(['UserMessage','ReviewText','ToolCall']);
    const malformed=JSON.parse(serializeDraft(graph));malformed.nodes[1].data.text=marker;
    expect(parseDraft(JSON.stringify(malformed))).toBeNull();
    const transfer=writeWorkflowTransfer(graph);expect(transfer).toMatchObject({ok:true});
    if(!('json' in transfer))throw Error(transfer.message);
    expect(transfer.json).not.toContain(marker);
    expect(readWorkflowTransfer(transfer.json)).toMatchObject({ok:true});
    expect(validateTextWorkflow(chain(...Array(MAX_WORKFLOW_STEPS).fill('ReviewText')))).toBeNull();
    expect(validateTextWorkflow(chain(...Array(MAX_WORKFLOW_STEPS+1).fill('ReviewText')))).toContain('at most 6');
    expect(validateTextWorkflow({...graph,edges:[]})).toContain('Connect every step');
  });
  it('can be copied as an ordinary visible preset step but not hidden in a named Sub-Workflow',()=>{
    const source=chain('ReviewText','NormalizeWhitespace'),destination=chain();
    const inserted=preparePresetInsertion(destination,source,'n0',serializeDraft(destination));
    expect(inserted).toMatchObject({ok:true,insertedSteps:2,insertedOperations:2});
    if(!('graph' in inserted))throw Error(inserted.message);
    const node=inserted.graph.nodes.find(n=>n.type==='ReviewText');expect(node).toBeDefined();
    expect(presetInsertionAnchors(inserted.graph)).toContainEqual({id:node!.id,label:expect.stringContaining('Review text (checkpoint)')});
    expect(previewTextWorkflow(inserted.graph)).toEqual(['Review text','Normalize whitespace']);
    expect(inspectNamedSubworkflow(source,'Named')).toMatchObject({ok:false,message:expect.stringContaining('must remain visible')});
    const parent=chain('SubWorkflow','ToolCall');
    expect(prepareNamedSubworkflow(parent,source,'Named','n1',serializeDraft(parent))).toMatchObject({ok:false});
    expect(readSubworkflow({name:'Invalid',steps:[{kind:'ReviewText'}]})).toBeNull();
  });
  it('is absent from the ordinary agent registry and only accepts exact frozen bounded manual input',async()=>{
    expect(globalRegistry.getByName(toolName)).toBeUndefined();
    expect(globalRegistry.toSchemaList().some(tool=>tool.name===toolName)).toBe(false);
    const prompt=vi.fn();onRequest(prompt);
    await expect(globalRegistry.execute(toolName,{text:original},context())).resolves.toMatchObject({success:false});
    const getter=vi.fn(()=>original),revoked=Proxy.revocable({text:'x'},{});revoked.revoke();
    const invalid=[null,[],{},Object.create({text:original}),{text:original,extra:1},
      Object.defineProperty({},'text',{get:getter,enumerable:true}),Object.defineProperty({},'text',{value:original,enumerable:false}),
      {text:'x'.repeat(MAX_WORKFLOW_INPUT+1)},revoked.proxy];
    for(const input of invalid){expect(prepareWorkflowTextInput(toolName,input)).toBeUndefined();
      await expect(globalRegistry.execute(toolName,input,context(),'interactive-text-workflow')).resolves.toMatchObject({success:false,error:'Invalid workflow text.'});}
    expect(getter).not.toHaveBeenCalled();expect(prompt).not.toHaveBeenCalled();
    expect(prepareWorkflowTextInput(toolName,{text:original})).toEqual({text:original});
    expect(Object.isFrozen(prepareWorkflowTextInput(toolName,{text:original}))).toBe(true);
  });
  it('uses the exact current frozen text preview, keeps CR/Unicode/whitespace and no model or raw audit payload',async()=>{
    const fetch=vi.fn(()=>{throw Error('network not allowed in manual review')});vi.stubGlobal('fetch',fetch);
    const seen:PermissionRequest[]=[];
    const before=new Set((await auditService.getLogs()).map(log=>log.id));
    const execute=vi.spyOn(getWorkflowTextTool(toolName)!.tool,'execute');
    onRequest((req,reply)=>{seen.push(req);expectReview(req,original);expect(execute).not.toHaveBeenCalled();allow(reply);});
    await expect(startTextWorkflow(chain('ReviewText'),original).outcome).resolves.toEqual({status:'text',output:original});
    expect(seen).toHaveLength(1);expect(execute).toHaveBeenCalledOnce();expect(fetch).not.toHaveBeenCalled();
    expect(execute.mock.calls[0][0]).toEqual({text:original});
    const logs=(await auditService.getLogs()).filter(log=>!before.has(log.id));
    expect(logs.map(log=>[log.actor,log.tool_name,log.event_type,log.success])).toEqual([
      ['manual-workflow',toolName,'tool_execution_end',true],['manual-workflow',toolName,'tool_execution_start',undefined],
    ]);
    expect(JSON.stringify(logs)).not.toContain(marker);expect(auditService.exportToCSV()).not.toContain(marker);
  });
  it('shows the current transformed text and requires a fresh approval per checkpoint and downstream operation',async()=>{
    const calls:string[]=[];
    const current=original.trim().replace(/\s+/gu,' ');
    onRequest((req,reply)=>{calls.push(req.toolName);expect(req.onceOnly).toBe(true);
      if(req.toolName===toolName)expectReview(req,current);else expect(req.preview).toBeUndefined();allow(reply);});
    const id='review-remembered-fixture';grants.push(id);permissionManager.addPermission({id,tool_category:'workflow:review-text',granted:true,granted_at:0,scope:'always'});
    const graph=chain('NormalizeWhitespace','ReviewText','ReviewText','ToolCall');
    const result={status:'done',words:current.split(/\s+/u).length};
    await expect(startTextWorkflow(graph,original).outcome).resolves.toEqual(result);
    await expect(startTextWorkflow(graph,original).outcome).resolves.toEqual(result);
    expect(calls).toEqual(Array(2).fill(['Workflow.normalizeWhitespace',toolName,toolName,'Utility.wordCount']).flat());
  });
  it('supports reviewing an empty intermediate text without making an empty marker into data',async()=>{
    const graph=chain('FilterLines','ReviewText');graph.nodes[1].data.filterLiteral='absent-literal';
    onRequest((req,reply)=>{if(req.toolName===toolName)expectReview(req,'');allow(reply);});
    await expect(startTextWorkflow(graph,original).outcome).resolves.toEqual({status:'text',output:''});
  });
  it('does not run the checkpoint or any downstream step after Deny, including an invalid broad grant',async()=>{
    const execute=vi.spyOn(getWorkflowTextTool(toolName)!.tool,'execute');const calls:string[]=[];
    let broad=false;
    onRequest((req,reply)=>{calls.push(req.toolName);expectReview(req,original);
      reply(broad?{granted:true,scope:'always'}:{granted:false,scope:'once'});});
    const graph=chain('ReviewText','ToolCall');
    await expect(startTextWorkflow(graph,original).outcome).resolves.toMatchObject({status:'failed',message:'Permission denied. Nothing was run.'});
    broad=true;
    await expect(startTextWorkflow(graph,original).outcome).resolves.toMatchObject({status:'failed',message:'Permission denied. Nothing was run.'});
    expect(calls).toEqual([toolName,toolName]);expect(execute).not.toHaveBeenCalled();
  });
  it('Stop during the actual pending preview dismisses access, ignores late consent and never runs downstream',async()=>{
    const execute=vi.spyOn(getWorkflowTextTool(toolName)!.tool,'execute');const calls:string[]=[];
    let notify!:(pending:{req:PermissionRequest;reply:(res:PermissionResponse)=>void})=>void;
    const pending=new Promise<{req:PermissionRequest;reply:(res:PermissionResponse)=>void}>(resolve=>{notify=resolve;});
    onRequest((req,reply)=>{calls.push(req.toolName);notify({req,reply});});
    const job=startTextWorkflow(chain('ReviewText','ToolCall'),original);
    const {req,reply}=await pending;expectReview(req,original);expect(canStopTextWorkflow(req.signal)).toBe(true);
    expect(stopTextWorkflow(req.signal)).toBe(true);allow(reply);
    await expect(job.outcome).resolves.toEqual({status:'cancelled'});expect(canStopTextWorkflow(req.signal)).toBe(false);
    expect(calls).toEqual([toolName]);expect(execute).not.toHaveBeenCalled();
  });
  it('Stop during review success audit delivery blocks the result and never offers a downstream step',async()=>{
    const calls:string[]=[];
    let reached!:()=>void,release!:()=>void;
    const delayed=new Promise<void>(resolve=>{reached=resolve;}),finish=new Promise<void>(resolve=>{release=resolve;});
    const originalWrite=auditService.writeLog.bind(auditService);
    const audit=vi.spyOn(auditService,'writeLog').mockImplementation(async entry=>{
      const log=await originalWrite(entry);
      if(entry.tool_name===toolName&&entry.event_type==='tool_execution_end'&&entry.success===true){reached();await finish;}
      return log;
    });
    onRequest((req,reply)=>{calls.push(req.toolName);expectReview(req,original);allow(reply);});
    const job=startTextWorkflow(chain('ReviewText','ToolCall'),original);
    try{await delayed;job.stop();expect(calls).toEqual([toolName]);}finally{release();}
    await expect(job.outcome).resolves.toEqual({status:'cancelled'});expect(calls).toEqual([toolName]);
    expect(audit).toHaveBeenCalledTimes(2);
  });
  it('uses the same owned preview and output even if a caller mutates the original argument while approval waits',async()=>{
    const input={text:original};
    onRequest((req,reply)=>{expectReview(req,original);input.text='changed by fixture';allow(reply);});
    await expect(globalRegistry.execute(toolName,input,context(),'interactive-text-workflow')).resolves.toMatchObject({success:true,output:original});
  });
  it('rejects any changed checkpoint implementation output before a downstream step or final result',async()=>{
    const execute=vi.spyOn(getWorkflowTextTool(toolName)!.tool,'execute').mockResolvedValue({success:true,output:original+' changed',duration_ms:0});
    const calls:string[]=[];onRequest((req,reply)=>{calls.push(req.toolName);expectReview(req,original);allow(reply);});
    await expect(startTextWorkflow(chain('ReviewText','ToolCall'),original).outcome).resolves.toMatchObject({status:'failed',message:expect.stringContaining('unexpected change')});
    expect(calls).toEqual([toolName]);expect(execute).toHaveBeenCalledOnce();
  });
  it('does not show or execute a checkpoint on an unselected condition path',async()=>{
    const graph=chain('Condition','ReviewText','ToolCall');graph.nodes[1].data.conditionLiteral='match';
    graph.edges=[{id:'condition',source:'n0',target:'n1'},{id:'yes',source:'n1',sourceHandle:'match',target:'n2'},
      {id:'no',source:'n1',sourceHandle:'otherwise',target:'n3'}];
    const calls:string[]=[];onRequest((req,reply)=>{calls.push(req.toolName);if(req.toolName===toolName)expectReview(req,'match this');allow(reply);});
    expect(previewTextWorkflow(graph)).toEqual(['If text contains · literal "match"','Match only · Review text','Otherwise only · Word count']);
    await expect(startTextWorkflow(graph,'not selected').outcome).resolves.toMatchObject({status:'done',words:2,condition:{selected:'otherwise'}});
    expect(calls).toEqual(['Workflow.containsLiteral','Utility.wordCount']);
    calls.length=0;
    await expect(startTextWorkflow(graph,'match this').outcome).resolves.toMatchObject({status:'text',output:'match this',condition:{selected:'match'}});
    expect(calls).toEqual(['Workflow.containsLiteral',toolName]);
  });
  it('renders one inert read-only review preview, preserving reversible CR notation and clear empty status',()=>{
    const content='<img src=x onerror=alert(1)>\r\nreview';
    const html=renderToStaticMarkup(<WorkflowReviewTextPreview content={content} requestId="fixture"/>);
    expect(html).toContain('aria-label="Exact workflow review text"');expect(html).toContain('readOnly=""');
    expect(html).toContain('Read-only JSON string notation');expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img');expect(JSON.parse(filePermissionPreview(content).value)).toBe(content);
    expect(renderToStaticMarkup(<WorkflowReviewTextPreview content="" requestId="empty"/>)).toContain('Empty text (0 characters).');
  });
});
