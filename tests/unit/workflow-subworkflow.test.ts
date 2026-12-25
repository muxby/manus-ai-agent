import { describe, expect, it, vi } from 'vitest';
import { permissionManager, type PermissionRequest, type PermissionResponse } from '../../src/agent-core/security/permissions';
import { globalRegistry } from '../../src/tools/registry';
import { auditService } from '../../src/agent-core/security/audit';
import { type WorkflowGraph,type WorkflowNodeKind,serializeDraft,decodeDraft,createHistory,workflowReducer,prepareDraft } from '../../src/components/workflows/workflowDraft';
import { inspectNamedSubworkflow,prepareNamedSubworkflow } from '../../src/components/workflows/workflowSubworkflowConfiguration';
import { readSubworkflow,SUBWORKFLOW_FORMAT } from '../../src/components/workflows/workflowSubworkflow';
import { loadPresetInventory,saveWorkflowPreset,openWorkflowPreset,removeWorkflowPreset } from '../../src/components/workflows/workflowPresets';
import { validateTextWorkflow,previewTextWorkflow,startTextWorkflow } from '../../src/components/workflows/textWorkflow';

const chain=(...types:WorkflowNodeKind[]):WorkflowGraph=>{
  const nodes=(['UserMessage',...types] as WorkflowNodeKind[]).map((type,i)=>({id:'n'+i,type,position:{x:250,y:i*100},data:{label:type}}));
  return {nodes,edges:nodes.slice(1).map((n,i)=>({id:'e'+i,source:nodes[i].id,target:n.id}))};
};
const source=()=>{
  const g=chain('TrimNonblankLines','DeduplicateLines','Loop');g.nodes[3].data.repeatCount=3;return g;
};
function configured(parent=chain('SubWorkflow','ToolCall'),child=source(),name='Clean and repeat',target='n1'){
  const result=prepareNamedSubworkflow(parent,child,name,target,serializeDraft(parent));if(!('graph' in result))throw Error(result.message);
  return result.graph;
}
function storage(){
  const values=new Map<string,string>();
  return {getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);},removeItem:(key:string)=>{values.delete(key);}};
}
describe('named local Sub-Workflow snapshots',()=>{
  it('is one node, persists marked version 2, has exact expanded plan and is undoable',()=>{
    const parent=chain('SubWorkflow','ToolCall'),before=serializeDraft(parent),graph=configured(parent);
    expect(serializeDraft(parent)).toBe(before);expect(graph.nodes).toHaveLength(3);expect(graph.edges).toHaveLength(2);
    expect(JSON.parse(before).version).toBe(1);
    const raw=serializeDraft(graph),decoded=decodeDraft(raw);
    expect(JSON.parse(raw)).toMatchObject({version:2,format:SUBWORKFLOW_FORMAT});
    expect(decoded).toMatchObject({ok:true,graph});expect(validateTextWorkflow(graph)).toBeNull();
    expect(previewTextWorkflow(graph)).toEqual([
      'Sub-Workflow "Clean and repeat" · Trim nonblank lines',
      'Sub-Workflow "Clean and repeat" · Remove duplicate lines',
      'Sub-Workflow "Clean and repeat" · Repeat text (fixed count): copy 2 of 3',
      'Sub-Workflow "Clean and repeat" · Repeat text (fixed count): copy 3 of 3',
      'Word count',
    ]);
    const edited=workflowReducer(createHistory(parent),{type:'replace',graph});
    expect(edited.past).toHaveLength(1);
    const undone=workflowReducer(edited,{type:'undo'});
    expect(serializeDraft(undone.present)).toBe(before);
    expect(serializeDraft(workflowReducer(undone,{type:'redo'}).present)).toBe(raw);
    expect(decodeDraft(JSON.stringify({...JSON.parse(raw),version:1}))).toMatchObject({ok:false});
    expect(decodeDraft(JSON.stringify({version:2,nodes:[],edges:[]}))).toMatchObject({ok:false,incompatibleVersion:true});
    const malformed=JSON.parse(raw);malformed.nodes[1].data.subworkflow.steps.push({kind:'ToolCall'});
    expect(decodeDraft(JSON.stringify(malformed))).toMatchObject({ok:false});
  });
  it('requires a current explicit preset and preserves independent snapshot through preset replacement',()=>{
    const s=storage(),parent=chain('SubWorkflow','ToolCall'),before=serializeDraft(parent);
    const saved=saveWorkflowPreset(s,loadPresetInventory(s),'Clean and repeat',source());
    const chosen=openWorkflowPreset(s,saved,'Clean and repeat');
    const g=configured(parent,chosen);
    const removed=removeWorkflowPreset(s,saved,'Clean and repeat');
    const changed=source();changed.nodes[3].data.repeatCount=2;
    saveWorkflowPreset(s,removed,'Clean and repeat',changed);
    expect(()=>openWorkflowPreset(s,saved,'Clean and repeat')).toThrow('Saved presets changed');
    chosen.nodes[3].data.repeatCount=4;
    expect(g.nodes[1].data.subworkflow?.steps.at(-1)).toEqual({kind:'Loop',copies:3});
    parent.nodes[1].data.label='Changed';
    expect(prepareNamedSubworkflow(parent,chosen,'Clean and repeat','n1',before)).toMatchObject({ok:false,message:expect.stringContaining('diagram changed')});
    expect(prepareNamedSubworkflow(parent,chosen,'Clean and repeat','n2',serializeDraft(parent))).toMatchObject({ok:false});
  });
  it('rejects recursive, numeric, unsafe, forked, over-budget or malformed snapshots before approval',async()=>{
    const listener=vi.fn();permissionManager.on('request',listener);
    try{
      const fork=chain('NormalizeWhitespace','CreateSlug');fork.edges[1].source='n0';
      const invalid=[chain('SubWorkflow'),chain('ToolCall'),chain('Parallel'),chain('JoinText'),chain('Condition'),fork,chain()];
      for(const child of invalid)expect(inspectNamedSubworkflow(child,'Example')).toMatchObject({ok:false});
      for(const snapshot of [
        {name:'',steps:[{kind:'CreateSlug'}]},{name:'bad\u202e',steps:[{kind:'CreateSlug'}]},
        {name:'x',steps:[{kind:'Shell',command:'never'}]},{name:'x',steps:[{kind:'SubWorkflow',steps:[]}]},
        {name:'x',steps:[{kind:'NormalizeWhitespace',grant:true}]},{name:'x',steps:[{kind:'FilterLines',literal:''}]},
        {name:'x',steps:[{kind:'Loop',copies:5}]},{name:'x',steps:[{kind:'Loop',copies:4},{kind:'Loop',copies:4},{kind:'CreateSlug'}]},
      ]){
        expect(readSubworkflow(snapshot)).toBeNull();
        const g=chain('SubWorkflow');g.nodes[1].data.subworkflow=snapshot as never;
        expect(prepareDraft(g)).toMatchObject({ok:false});expect(validateTextWorkflow(g)).not.toBeNull();
        await expect(startTextWorkflow(g,'safe').outcome).resolves.toMatchObject({status:'failed'});
      }
      let over=configured(chain('SubWorkflow','SubWorkflow'),source(),'One');
      over=configured(over,source(),'Two','n2');
      expect(validateTextWorkflow(over)).toMatch(/at most 6/);
      await expect(startTextWorkflow(over,'safe').outcome).resolves.toMatchObject({status:'failed'});
      const bad=configured();bad.edges.push({id:'self',source:'n1',target:'n1'});
      expect(validateTextWorkflow(bad)).not.toBeNull();
      await expect(startTextWorkflow(bad,'safe').outcome).resolves.toMatchObject({status:'failed'});
      expect(listener).not.toHaveBeenCalled();
    }finally{permissionManager.off('request',listener);}
  });
  it('executes real registry operations with fresh approval, correct data and no auto-run, deny/stop discard all, stale responses do not advance',async()=>{
    const calls:Array<[PermissionRequest,(response:PermissionResponse)=>void]>=[];
    let mode:'allow'|'deny'|'pending'='deny';
    const onRequest=(req:PermissionRequest,respond:(response:PermissionResponse)=>void)=>{
      calls.push([req,respond]);expect(req.onceOnly).toBe(true);
      expect(req.actionDescription).not.toContain('local-private-workflow-canary');
      if(mode!=='pending')respond({granted:!(mode==='deny'&&req.actionDescription.includes('Copy 3 of 3.')),scope:'once'});
    };
    permissionManager.on('request',onRequest);
    const spy=vi.spyOn(globalRegistry,'execute');
    try{
      const graph=configured(),text='local-private-workflow-canary\nlocal-private-workflow-canary\n another ';
      expect(spy).not.toHaveBeenCalled();expect(calls).toHaveLength(0);
      await expect(startTextWorkflow(graph,text).outcome).resolves.toMatchObject({status:'failed',message:expect.stringContaining('was denied')});
      expect(calls.map(([req])=>req.toolName)).toEqual(['Workflow.trimNonblankLines','Workflow.deduplicateLines','Workflow.appendRepeatCopy','Workflow.appendRepeatCopy']);
      const stale=calls.at(-1)!;stale[1]({granted:true,scope:'always'});calls.length=0;mode='allow';
      const progress:string[]=[];
      // Even a mid-approval source edit cannot alter the compiled snapshot.
      const resumed=await startTextWorkflow(graph,text,p=>{
        progress.push(p.label);expect(p.expanded).toBe(true);expect(p.total).toBe(5);
        graph.nodes[1].data.subworkflow={name:'Changed',steps:[{kind:'CreateSlug'}]};
      }).outcome;
      expect(resumed).toEqual({status:'done',words:6});expect(calls).toHaveLength(5);
      expect(progress).toHaveLength(5);expect(progress[2]).toContain('copy 2 of 3');
      expect(calls.every(([req])=>req.signal!==stale[0].signal)).toBe(true);
      expect(JSON.stringify(await auditService.getLogs())).not.toContain('local-private-workflow-canary');
      mode='pending';calls.length=0;
      const stopped=startTextWorkflow(configured(),text);
      await vi.waitFor(()=>expect(calls).toHaveLength(1));stopped.stop();
      await expect(stopped.outcome).resolves.toEqual({status:'cancelled'});
      calls[0][1]({granted:true,scope:'always'});expect(calls).toHaveLength(1);
    }finally{permissionManager.off('request',onRequest);spy.mockRestore();}
  });
  it.each(['always','session'] as const)('a malformed %s scope stops the actual named workflow before later steps or a result',async scope=>{
    const calls:PermissionRequest[]=[];
    const handler=(req:PermissionRequest,respond:(r:PermissionResponse)=>void)=>{
      calls.push(req);respond({granted:true,scope});
    };
    permissionManager.on('request',handler);
    try{
      await expect(startTextWorkflow(configured(),'local synthetic text').outcome)
        .resolves.toEqual({status:'failed',message:'Permission denied. Nothing was run.'});
      expect(calls.map(req=>req.toolName)).toEqual(['Workflow.trimNonblankLines']);
    }finally{permissionManager.off('request',handler);}
  });
  it('feeds one approved text output into ordered joins and keeps expanded scheduling stable across diagram order and ID collisions',async()=>{
    const parent=chain('SubWorkflow','CreateSlug','JoinText');
    // This actual parent name collides with the compiler's preferred internal
    // identifier. The plan must allocate a distinct internal step.
    parent.nodes[2].id='subflow_expanded_1';
    parent.edges=[{id:'subflow_edge_1',source:'n0',target:'n1'},
      {id:'rootSlug',source:'n0',target:'subflow_expanded_1'},
      {id:'first',source:'n1',target:'n3',targetHandle:'first'},
      {id:'second',source:'subflow_expanded_1',target:'n3',targetHandle:'second'}];
    const child=chain('TrimNonblankLines','DeduplicateLines');
    const graph=configured(parent,child,'Clean','n1');
    expect(validateTextWorkflow(graph)).toBeNull();
    const reordered={nodes:[...graph.nodes].reverse(),edges:[...graph.edges].reverse()};
    expect(previewTextWorkflow(reordered)).toEqual(previewTextWorkflow(graph));
    const names:string[]=[];const allow=(r:PermissionRequest,respond:(response:PermissionResponse)=>void)=>{names.push(r.toolName);respond({granted:true,scope:'once'});};
    permissionManager.on('request',allow);
    try{
      await expect(startTextWorkflow(reordered,' Hi there \n Hi there ').outcome).resolves.toEqual({status:'text',output:'Hi there\nhi-there-hi-there'});
      expect(names.at(-1)).toBe('Workflow.joinText');expect(names).toHaveLength(4);
      expect(new Set(names)).toEqual(new Set(['Workflow.trimNonblankLines','Workflow.deduplicateLines','Utility.slugify','Workflow.joinText']));
    }finally{permissionManager.off('request',allow);}
  });
  it('does not execute an unselected conditional child and preserves full visible literal plan',async()=>{
    const parent=chain('Condition','SubWorkflow','CreateSlug');parent.nodes[1].data.conditionLiteral='urgent';
    parent.edges=[{id:'a',source:'n0',target:'n1'},{id:'b',source:'n1',sourceHandle:'match',target:'n2'},{id:'c',source:'n1',sourceHandle:'otherwise',target:'n3'}];
    const child=chain('FilterLines','NormalizeWhitespace');child.nodes[1].data.filterLiteral='urgent';
    const graph=configured(parent,child,'Keep urgent','n2');
    expect(previewTextWorkflow(graph)).toEqual(expect.arrayContaining(['Match only · Sub-Workflow "Keep urgent" · Keep matching lines · literal "urgent"']));
    const names:string[]=[];const allow=(r:PermissionRequest,respond:(response:PermissionResponse)=>void)=>{names.push(r.toolName);respond({granted:true,scope:'once'});};
    permissionManager.on('request',allow);
    try{
      await expect(startTextWorkflow(graph,'  not a match  ').outcome).resolves.toMatchObject({status:'text',output:'not-a-match',condition:{selected:'otherwise',skippedSteps:2}});
      expect(names).toEqual(['Workflow.containsLiteral','Utility.slugify']);
      names.length=0;
      await expect(startTextWorkflow(graph,' urgent   item\n no ').outcome).resolves.toMatchObject({status:'text',output:'urgent item',condition:{selected:'match'}});
      expect(names).toEqual(['Workflow.containsLiteral','Workflow.filterLines','Workflow.normalizeWhitespace']);
    }finally{permissionManager.off('request',allow);}
  });
});
