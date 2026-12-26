import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {permissionManager,type PermissionRequest,type PermissionResponse} from '../../src/agent-core/security/permissions';
import {auditService} from '../../src/agent-core/security/audit';
import {globalRegistry} from '../../src/tools/registry';
import {getWorkflowTextTool,prepareWorkflowTextInput,MAX_WORKFLOW_INPUT} from '../../src/tools/workflowTextTools';
import {splitWorkflowFirstLine,validateWorkflowSplitOutput} from '../../src/lib/workflowSplit';
import {startTextWorkflow,stopTextWorkflow,canStopTextWorkflow,validateTextWorkflow,previewTextWorkflow} from '../../src/components/workflows/textWorkflow';
import {type WorkflowGraph,type WorkflowNodeKind,decodeDraft,serializeDraft,prepareManualConnection} from '../../src/components/workflows/workflowDraft';
import {readWorkflowTransfer,writeWorkflowTransfer} from '../../src/components/workflows/workflowTransfer';
import {preparePresetInsertion} from '../../src/components/workflows/workflowPresetInsertion';
import {inspectNamedSubworkflow} from '../../src/components/workflows/workflowSubworkflowConfiguration';
import {readSubworkflow} from '../../src/components/workflows/workflowSubworkflow';
import {WorkflowSplitTextPreview} from '../../src/components/layout/WorkflowSplitTextPreview';

const splitName='Workflow.splitFirstLine', reviewName='Workflow.reviewText';
const marker='SYNTHETIC_SPLIT_PRIVATE_CANARY';
const original='  '+marker+' 🌿\r\n second \rthird\n  ';
const firstLine='  '+marker+' 🌿',rest=' second \rthird\n  ';
const listeners:Array<(req:PermissionRequest,reply:(res:PermissionResponse)=>void)=>void>=[];
const grants:string[]=[];
function onRequest(handler:typeof listeners[number]){listeners.push(handler);permissionManager.on('request',handler);}
afterEach(()=>{for(const listener of listeners.splice(0))permissionManager.off('request',listener);
  for(const id of grants.splice(0))permissionManager.revokePermission(id);vi.restoreAllMocks();vi.unstubAllGlobals();});
const node=(id:string,type:WorkflowNodeKind):WorkflowGraph['nodes'][number]=>({id,type,position:{x:0,y:0},data:{label:type}});
const allow=(reply:(res:PermissionResponse)=>void)=>reply({granted:true,scope:'once'});
const context=()=>({sessionId:'local-text-workflow',workingDirectory:'',signal:new AbortController().signal,onProgress:()=>{}});
function graph(join=false):WorkflowGraph {
  const result:WorkflowGraph={nodes:[node('root','UserMessage'),node('split','SplitFirstLine'),node('z-first','ReviewText'),node('a-rest','ReviewText')],
    edges:[{id:'root-split',source:'root',target:'split'},{id:'line',source:'split',sourceHandle:'first-line',target:'z-first'},
      {id:'rest',source:'split',sourceHandle:'rest',target:'a-rest'}]};
  if(join){result.nodes.push(node('join','JoinText'));result.edges.push(
    {id:'first',source:'z-first',target:'join',targetHandle:'first'},{id:'second',source:'a-rest',target:'join',targetHandle:'second'});}
  return result;
}
function expectSplit(req:PermissionRequest,text:string){
  expect(req.toolName).toBe(splitName);expect(req.category).toBe('workflow:split-first-line');expect(req.onceOnly).toBe(true);
  expect(req.preview).toEqual({kind:'workflow-split',content:text});expect(Object.isFrozen(req.preview)).toBe(true);
  expect(req.actionDescription).toContain('First line and Rest');expect(req.actionDescription).toContain('No text is sent to a model.');
  expect(req.actionDescription).not.toContain(marker);
}

describe('bounded first-line split in actual local manual workflow',()=>{
  it.each([
    ['', '', ''], ['one','one',''], ['\nnext','','next'], ['last\n','last',''],
    ['a\rb\r\nc\n','a','b\r\nc\n'], ['\r\n\n','', '\n'],
    ['α🌿\u2028\u2029\n漢字','α🌿\u2028\u2029','漢字'], [original,firstLine,rest],
  ])('splits exactly once with original whitespace and Unicode, %j',(input,first,remaining)=>{
    const parts=splitWorkflowFirstLine(input);expect(parts).toEqual({firstLine:first,rest:remaining});expect(Object.isFrozen(parts)).toBe(true);
    expect(validateWorkflowSplitOutput(parts,input)).toEqual(parts);
  });
  it('accepts exact full boundary and rejects malformed pair without reading getters or forwarding supplied object',()=>{
    const input='x'.repeat(MAX_WORKFLOW_INPUT-2)+'\r\n';
    const parts=splitWorkflowFirstLine(input);expect(parts.firstLine.length).toBe(MAX_WORKFLOW_INPUT-2);expect(parts.rest).toBe('');
    const data={firstLine:'a',rest:'b'};const retained=validateWorkflowSplitOutput(data,'a\nb');expect(retained).not.toBe(data);
    data.firstLine='wrong';expect(retained).toEqual({firstLine:'a',rest:'b'});
    const getter=vi.fn(()=> 'a');const revoked=Proxy.revocable({firstLine:'a',rest:'b'},{});revoked.revoke();
    for(const invalid of [null,[],{}, {firstLine:'a'}, {firstLine:'a',rest:'wrong'}, {firstLine:'a',rest:'b',extra:1},
      {firstLine:'b',rest:'a'},{firstLine:'a',rest:'b',[Symbol('extra')]:true},Object.create({firstLine:'a',rest:'b'}),
      Object.defineProperty({rest:'b'},'firstLine',{get:getter,enumerable:true}),
      Object.defineProperty({rest:'b'},'firstLine',{value:'a',enumerable:false}),revoked.proxy])
      expect(validateWorkflowSplitOutput(invalid,'a\nb')).toBeUndefined();
    expect(getter).not.toHaveBeenCalled();
  });
  it('compiles separate labeled paths and stable Join order, independent of edge array order',()=>{
    const joined=graph(true);const plan=['Split first line','Rest · Review text','First line · Review text','Mixed inputs · Join text'];
    expect(validateTextWorkflow(joined)).toBeNull();expect(previewTextWorkflow(joined)).toEqual(plan);
    joined.nodes.reverse();joined.edges.reverse();expect(previewTextWorkflow(joined)).toEqual(plan);
    const direct=graph(true);direct.nodes=direct.nodes.filter(n=>n.id!=='z-first');
    direct.edges=direct.edges.filter(e=>e.id!=='first');direct.edges.find(e=>e.id==='line')!.target='join';
    direct.edges.find(e=>e.id==='line')!.targetHandle='first';
    expect(validateTextWorkflow(direct)).toBeNull();expect(previewTextWorkflow(direct)).toEqual(['Split first line','Rest · Review text','Mixed inputs · Join text']);
  });
  it('rejects missing, duplicate, unknown, same-target, leaf, cycle, orphan and non-Split named output diagrams before consent',async()=>{
    const variants:Array<(g:WorkflowGraph)=>void>=[
      g=>{g.edges.pop();},g=>{g.edges[2].sourceHandle='first-line';},g=>{g.edges[2].sourceHandle='otherwise';},
      g=>{g.edges[2].sourceHandle=null;},g=>{g.edges[2].target='z-first';},g=>{g.edges[0].sourceHandle='rest';},
      g=>{g.edges[0].source='a-rest';},g=>{g.nodes.push(node('orphan','ReviewText'));},
      g=>{g.nodes=[node('root','UserMessage'),node('split','SplitFirstLine')];g.edges=g.edges.slice(0,1);},
      g=>{g.nodes=[node('root','UserMessage'),node('split','SplitFirstLine'),node('join','JoinText')];
        g.edges=[g.edges[0],{id:'first',source:'split',sourceHandle:'first-line',target:'join',targetHandle:'first'},
          {id:'second',source:'split',sourceHandle:'rest',target:'join',targetHandle:'second'}];},
    ];
    const listener=vi.fn();onRequest(listener);
    for(const mutate of variants){const invalid=graph();mutate(invalid);
      expect(validateTextWorkflow(invalid)).not.toBeNull();expect(previewTextWorkflow(invalid)).toEqual([]);
      await expect(startTextWorkflow(invalid,original).outcome).resolves.toMatchObject({status:'failed'});}
    expect(listener).not.toHaveBeenCalled();
  });
  it('allows exact cap6 including repeat append; refuses multiple Split, condition, named Sub-Workflow and over-cap',async()=>{
    const atCap=graph(true);atCap.nodes.push({...node('loop','Loop'),data:{label:'Repeat',repeatCount:3}});
    atCap.edges.push({id:'append',source:'join',target:'loop'});expect(validateTextWorkflow(atCap)).toBeNull();
    expect(previewTextWorkflow(atCap)).toHaveLength(6);
    const over=structuredClone(atCap);over.nodes.find(n=>n.id==='loop')!.data.repeatCount=4;
    expect(validateTextWorkflow(over)).toContain('at most 6 planned local operations');
    const two=graph();two.nodes.push(node('extra','SplitFirstLine'));expect(validateTextWorkflow(two)).toContain('at most one Split');
    const condition=graph();condition.nodes.push({...node('condition','Condition'),data:{label:'If',conditionLiteral:'x'}});
    expect(validateTextWorkflow(condition)).toContain('cannot be combined with If text contains');
    const named=graph();named.nodes.push(node('named','SubWorkflow'));
    expect(validateTextWorkflow(named)).toContain('without a named Sub-Workflow');
    const listener=vi.fn();onRequest(listener);
    for(const g of [over,two,condition,named])await expect(startTextWorkflow(g,original).outcome).resolves.toMatchObject({status:'failed'});
    expect(listener).not.toHaveBeenCalled();
  });
  it('named manual connection only allows distinct exact split outputs and preserves diagram-only save/export',()=>{
    const partial=graph();partial.edges=partial.edges.slice(0,1);
    expect(prepareManualConnection(partial,'split','z-first',null,null)).toMatchObject({message:expect.stringContaining('First line or Rest')});
    expect(prepareManualConnection(partial,'split','z-first',null,'first-line')).toEqual({connection:{source:'split',target:'z-first',sourceHandle:'first-line',targetHandle:null}});
    partial.edges.push({id:'first',source:'split',target:'z-first',sourceHandle:'first-line'});
    expect(prepareManualConnection(partial,'split','a-rest',null,'first-line')).toMatchObject({message:expect.stringContaining('distinct step')});
    expect(prepareManualConnection(partial,'split','z-first',null,'rest')).toMatchObject({message:expect.stringContaining('distinct step')});
    expect(prepareManualConnection(partial,'split','a-rest',null,'rest')).toMatchObject({connection:{source:'split',target:'a-rest',sourceHandle:'rest',targetHandle:null}});
    const full=graph();const saved=serializeDraft(full);expect(saved).not.toContain(marker);
    const imported=decodeDraft(saved);expect(imported).toMatchObject({ok:true});
    if(!('graph' in imported))throw Error(imported.message);expect(validateTextWorkflow(imported.graph)).toBeNull();
    expect(imported.graph.edges.map(e=>e.sourceHandle)).toEqual([null,'first-line','rest']);
    const raw=JSON.parse(saved);raw.nodes[1].data.text=marker;expect(decodeDraft(JSON.stringify(raw))).toMatchObject({ok:false});
    const transfer=writeWorkflowTransfer(full);expect(transfer).toMatchObject({ok:true});
    if(!('json' in transfer))throw Error(transfer.message);expect(transfer.json).not.toContain(marker);expect(readWorkflowTransfer(transfer.json)).toMatchObject({ok:true});
    const anchor:WorkflowGraph={nodes:[node('root','UserMessage')],edges:[]};
    expect(preparePresetInsertion(anchor,full,'root',serializeDraft(anchor))).toMatchObject({ok:false});
    expect(inspectNamedSubworkflow(full,'Named')).toMatchObject({ok:false});expect(readSubworkflow({name:'Hidden',steps:[{kind:'SplitFirstLine'}]})).toBeNull();
  });
  it('is absent from ordinary Agent registry and uses strict frozen current manual input only',async()=>{
    expect(globalRegistry.getByName(splitName)).toBeUndefined();expect(globalRegistry.toSchemaList().some(t=>t.name===splitName)).toBe(false);
    const listener=vi.fn();onRequest(listener);
    await expect(globalRegistry.execute(splitName,{text:original},context())).resolves.toMatchObject({success:false});
    const getter=vi.fn(()=>original);const revoked=Proxy.revocable({text:original},{});revoked.revoke();
    for(const invalid of [null,[],{},Object.create({text:original}),{text:original,extra:1},
      Object.defineProperty({},'text',{get:getter,enumerable:true}),Object.defineProperty({},'text',{value:original,enumerable:false}),
      {text:'x'.repeat(MAX_WORKFLOW_INPUT+1)},revoked.proxy]){
      expect(prepareWorkflowTextInput(splitName,invalid)).toBeUndefined();
      await expect(globalRegistry.execute(splitName,invalid,context(),'interactive-text-workflow')).resolves.toMatchObject({success:false,error:'Invalid workflow text.'});
    }
    expect(getter).not.toHaveBeenCalled();expect(listener).not.toHaveBeenCalled();
    permissionManager.off('request',listener);
    const input={text:original};const execution=vi.spyOn(getWorkflowTextTool(splitName)!.tool,'execute');
    onRequest((req,reply)=>{expectSplit(req,original);expect(execution).not.toHaveBeenCalled();input.text='changed';allow(reply);});
    await expect(globalRegistry.execute(splitName,input,context(),'interactive-text-workflow')).resolves.toMatchObject({success:true,output:{firstLine,rest}});
    expect(execution).toHaveBeenCalledOnce();expect(execution.mock.calls[0][0]).toEqual({text:original});expect(Object.isFrozen(execution.mock.calls[0][0])).toBe(true);
  });
  it('runs actual Split then exact per-port Review approvals in stable sequential order with no network, raw audit or persisted run text',async()=>{
    const fetch=vi.fn(()=>{throw Error('network disallowed in manual text')});vi.stubGlobal('fetch',fetch);
    const before=new Set((await auditService.getLogs()).map(log=>log.id));
    const requests:PermissionRequest[]=[];const execution=vi.spyOn(getWorkflowTextTool(splitName)!.tool,'execute');
    const seenGraph=graph();seenGraph.nodes.reverse();seenGraph.edges.reverse();
    onRequest((req,reply)=>{requests.push(req);expect(req.onceOnly).toBe(true);expect(req.actionDescription).not.toContain(marker);
      if(req.toolName===splitName){expectSplit(req,original);expect(execution).not.toHaveBeenCalled();}
      else expect(req.preview).toEqual({kind:'workflow-review',content:requests.length===2?rest:firstLine});allow(reply);});
    await expect(startTextWorkflow(seenGraph,original,({step})=>{if(step===1){seenGraph.edges=[];seenGraph.nodes=[];}}).outcome).resolves.toEqual({status:'branches',outputs:[
      {step:2,label:'Rest · Review text',status:'text',output:rest},{step:3,label:'First line · Review text',status:'text',output:firstLine},
    ]});
    expect(requests.map(req=>req.toolName)).toEqual([splitName,reviewName,reviewName]);expect(execution).toHaveBeenCalledOnce();expect(fetch).not.toHaveBeenCalled();
    const logs=(await auditService.getLogs()).filter(log=>!before.has(log.id));
    expect(logs.filter(log=>log.tool_name===splitName).map(log=>[log.actor,log.event_type,log.success])).toEqual([
      ['manual-workflow','tool_execution_end',true],['manual-workflow','tool_execution_start',undefined],
    ]);expect(JSON.stringify(logs)).not.toContain(marker);expect(auditService.exportToCSV()).not.toContain(marker);
  });
  it('joins approved text in exact target-port order and handles empty parts without fallback',async()=>{
    const calls:string[]=[];onRequest((req,reply)=>{calls.push(req.toolName);allow(reply);});
    await expect(startTextWorkflow(graph(true),original).outcome).resolves.toEqual({status:'text',output:firstLine+'\n'+rest});
    const swapped=graph(true);swapped.edges=swapped.edges.map(e=>({...e,targetHandle:e.targetHandle==='first'?'second':e.targetHandle==='second'?'first':e.targetHandle}));
    await expect(startTextWorkflow(swapped,original).outcome).resolves.toEqual({status:'text',output:rest+'\n'+firstLine});
    await expect(startTextWorkflow(graph(true),'one').outcome).resolves.toEqual({status:'text',output:'one\n'});
    await expect(startTextWorkflow(graph(true),'\nrest').outcome).resolves.toEqual({status:'text',output:'\nrest'});
    const direct=graph(true);direct.nodes=direct.nodes.filter(n=>n.id!=='z-first');direct.edges=direct.edges.filter(e=>e.id!=='first');
    direct.edges.find(e=>e.id==='line')!.target='join';direct.edges.find(e=>e.id==='line')!.targetHandle='first';
    await expect(startTextWorkflow(direct,'a\r\nb').outcome).resolves.toEqual({status:'text',output:'a\nb'});
    expect(calls).toEqual([...Array(4)].flatMap(()=>[splitName,reviewName,reviewName,'Workflow.joinText']).concat([splitName,reviewName,'Workflow.joinText']));
  });
  it('enforces the full text cap through actual split outputs and refuses a Join that would add one extra LF',async()=>{
    const calls:string[]=[];onRequest((req,reply)=>{calls.push(req.toolName);allow(reply);});
    const full='x'.repeat(MAX_WORKFLOW_INPUT);
    const completed=await startTextWorkflow(graph(),full).outcome;
    expect(completed).toEqual({status:'branches',outputs:[
      {step:2,label:'Rest · Review text',status:'text',output:''},{step:3,label:'First line · Review text',status:'text',output:full},
    ]});
    await expect(startTextWorkflow(graph(true),full).outcome).resolves.toEqual({status:'failed',message:'Join text would exceed the workflow text limit.'});
    expect(calls).toEqual([splitName,reviewName,reviewName,splitName,reviewName,reviewName]);
    await expect(startTextWorkflow(graph(),full+'x').outcome).resolves.toMatchObject({status:'failed'});
    expect(calls).toHaveLength(6);
  });
  it('requires fresh approval even with prior remembered grant; deny or malformed broad approval has no downstream or result',async()=>{
    const id='split-remembered-fixture';grants.push(id);permissionManager.addPermission({id,tool_category:'workflow:split-first-line',granted:true,scope:'always',granted_at:0});
    const execution=vi.spyOn(getWorkflowTextTool(splitName)!.tool,'execute');
    const seen:PermissionRequest[]=[];let response:PermissionResponse={granted:false,scope:'once'};
    onRequest((req,reply)=>{seen.push(req);expectSplit(req,original);reply(response);});
    for(const next of [{granted:false,scope:'once'},{granted:true,scope:'always'},{granted:true,scope:'session'}] as PermissionResponse[]){
      response=next;await expect(startTextWorkflow(graph(),original).outcome).resolves.toEqual({status:'failed',message:'Permission denied. Nothing was run.'});}
    expect(seen).toHaveLength(3);expect(execution).not.toHaveBeenCalled();
  });
  it('Stop while split pending rejects late approval; subsequent clean run not reused',async()=>{
    const execution=vi.spyOn(getWorkflowTextTool(splitName)!.tool,'execute');const pending=vi.fn();onRequest(pending);
    const run=startTextWorkflow(graph(),original);await vi.waitFor(()=>expect(pending).toHaveBeenCalledOnce());
    const [request,reply]=pending.mock.calls[0];expectSplit(request,original);expect(canStopTextWorkflow(request.signal)).toBe(true);
    expect(stopTextWorkflow(request.signal)).toBe(true);await expect(run.outcome).resolves.toEqual({status:'cancelled'});
    allow(reply);expect(execution).not.toHaveBeenCalled();expect(canStopTextWorkflow(request.signal)).toBe(false);
    permissionManager.off('request',pending);onRequest((req,respond)=>{expect(req.onceOnly).toBe(true);allow(respond);});
    await expect(startTextWorkflow(graph(true),'a\nb').outcome).resolves.toEqual({status:'text',output:'a\nb'});expect(execution).toHaveBeenCalledOnce();
  });
  it('denial or Stop on later sibling discards all leaves, no final or Join; invalid split pair stops before any branch',async()=>{
    let count=0;const seen:string[]=[];const deny=(req:PermissionRequest,reply:(res:PermissionResponse)=>void)=>{seen.push(req.toolName);reply({granted:++count<3,scope:'once'});};onRequest(deny);
    await expect(startTextWorkflow(graph(),original).outcome).resolves.toMatchObject({status:'failed',message:expect.stringContaining('First line · Review text')});
    expect(seen).toEqual([splitName,reviewName,reviewName]);permissionManager.off('request',deny);
    count=0;const pending=vi.fn((_req:PermissionRequest,reply:(res:PermissionResponse)=>void)=>{if(++count<3)allow(reply);});onRequest(pending);
    const run=startTextWorkflow(graph(true),original);await vi.waitFor(()=>expect(pending).toHaveBeenCalledTimes(3));run.stop();
    await expect(run.outcome).resolves.toEqual({status:'cancelled'});allow(pending.mock.calls[2][1]);expect(pending).toHaveBeenCalledTimes(3);permissionManager.off('request',pending);
    const bad=vi.spyOn(getWorkflowTextTool(splitName)!.tool,'execute').mockResolvedValue({success:true,output:{firstLine:'wrong',rest},duration_ms:0});
    const requests=vi.fn((_req:PermissionRequest,reply:(res:PermissionResponse)=>void)=>allow(reply));onRequest(requests);
    await expect(startTextWorkflow(graph(true),original).outcome).resolves.toMatchObject({status:'failed',message:expect.stringContaining('unexpected parts')});
    expect(bad).toHaveBeenCalledOnce();expect(requests).toHaveBeenCalledOnce();
  });
  it('Stop during actual split result audit delivery prevents the approved pair reaching any downstream request',async()=>{
    const requests:string[]=[];onRequest((req,reply)=>{requests.push(req.toolName);allow(reply);});
    let reached!:()=>void,release!:()=>void;
    const arrived=new Promise<void>(resolve=>{reached=resolve;}),finish=new Promise<void>(resolve=>{release=resolve;});
    const write=auditService.writeLog.bind(auditService);
    vi.spyOn(auditService,'writeLog').mockImplementation(async entry=>{
      const logged=await write(entry);if(entry.tool_name===splitName&&entry.event_type==='tool_execution_end'&&entry.success){reached();await finish;}return logged;});
    const run=startTextWorkflow(graph(true),original);
    try{await arrived;run.stop();expect(requests).toEqual([splitName]);}finally{release();}
    await expect(run.outcome).resolves.toEqual({status:'cancelled'});expect(requests).toEqual([splitName]);
  });
  it('read-only component shows both exact proposed parts, delimiter type and explicit empty state without hidden original',()=>{
    const html=renderToStaticMarkup(<WorkflowSplitTextPreview content={original} requestId="id"/>);
    expect(html).toContain('First delimiter to remove: CRLF');expect(html).toContain('Exact split first line');expect(html).toContain('Exact split rest');
    expect(html).toContain('Read-only JSON string notation preserves exact CR/LF');expect(html).toContain('readOnly');
    expect(html).toContain(marker);expect(html.split(marker)).toHaveLength(2);expect(html).toContain('No text is sent to a model.');
    expect(html).toContain('second \\rthird\\n');
    const empty=renderToStaticMarkup(<WorkflowSplitTextPreview content={'unbroken'} requestId="id"/>);
    expect(empty).toContain('None (Rest is empty)');expect(empty).toContain('Empty text (0 characters).');
  });
});
