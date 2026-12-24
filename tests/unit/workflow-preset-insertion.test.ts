import { describe, expect, it, vi } from 'vitest';
import { inspectPresetChain, preparePresetInsertion, presetInsertionAnchors } from '../../src/components/workflows/workflowPresetInsertion';
import { loadPresetInventory, saveWorkflowPreset, openWorkflowPreset, removeWorkflowPreset, WORKFLOW_PRESETS_KEY } from '../../src/components/workflows/workflowPresets';
import { createHistory, serializeDraft, workflowReducer, type WorkflowGraph, type WorkflowNodeKind } from '../../src/components/workflows/workflowDraft';
import { startTextWorkflow, stopTextWorkflow, validateTextWorkflow } from '../../src/components/workflows/textWorkflow';
import { permissionManager, type PermissionRequest, type PermissionResponse } from '../../src/agent-core/security/permissions';
import { globalRegistry } from '../../src/tools/registry';

function chain(kinds:WorkflowNodeKind[],prefix='n'):WorkflowGraph{
  const nodes=(['UserMessage',...kinds] as WorkflowNodeKind[]).map((type,i)=>({
    id:prefix+i,type,position:{x:100,y:100*i},data:{label:type},
  }));
  return {nodes,edges:nodes.slice(1).map((node,i)=>({id:prefix+'e'+i,source:nodes[i].id,target:node.id}))};
}
function repeat(count:number,terminal=false):WorkflowGraph{
  const graph=chain(terminal?['Loop','ToolCall']:['Loop'],'source');
  graph.nodes[1].data.repeatCount=count;return graph;
}
function condition():WorkflowGraph{
  const graph=chain(['Condition','NormalizeWhitespace','CreateSlug']);
  graph.nodes[1].data.conditionLiteral='urgent';
  graph.edges=[
    {id:'a',source:'n0',target:'n1'},
    {id:'b',source:'n1',sourceHandle:'match',target:'n2'},
    {id:'c',source:'n1',sourceHandle:'otherwise',target:'n3'},
  ];
  return graph;
}
function joined():WorkflowGraph{
  const graph=chain(['CreateSlug','NormalizeWhitespace','JoinText']);
  graph.edges=[
    {id:'a',source:'n0',target:'n1'},{id:'b',source:'n0',target:'n2'},
    {id:'c',source:'n1',target:'n3',targetHandle:'first'},{id:'d',source:'n2',target:'n3',targetHandle:'second'},
  ];
  return graph;
}
function storage(){
  let raw:string|null=null;
  return{
    getItem:vi.fn((key:string)=>key===WORKFLOW_PRESETS_KEY?raw:null),
    setItem:vi.fn((key:string,value:string)=>{if(key===WORKFLOW_PRESETS_KEY)raw=value;}),
  };
}

describe('explicit visible preset step insertion',()=>{
  it('copies a linear preset into real visible nodes/edges with fresh bounded IDs, one Undo and no source/destination mutation',()=>{
    const destination=chain(['NormalizeWhitespace']);
    destination.nodes[1].id='preset_step_1';
    destination.edges[0].id='preset_edge_1';
    destination.edges[0].target='preset_step_1';
    const source=repeat(3,true);
    const before=serializeDraft(destination),original=serializeDraft(source);
    const plan=preparePresetInsertion(destination,source,'preset_step_1',before);
    if(!('graph' in plan))throw Error(plan.message);
    expect(plan.insertedSteps).toBe(2);expect(plan.insertedOperations).toBe(3);
    expect(plan.graph.nodes.map(n=>n.id)).toEqual(['n0','preset_step_1','preset_step_2','preset_step_3']);
    expect(plan.graph.nodes.map(n=>n.type)).toEqual(['UserMessage','NormalizeWhitespace','Loop','ToolCall']);
    expect(plan.graph.nodes[2].data.repeatCount).toBe(3);
    expect(plan.graph.edges.map(e=>[e.id,e.source,e.target])).toEqual([
      ['preset_edge_1','n0','preset_step_1'],['preset_edge_2','preset_step_1','preset_step_2'],
      ['preset_edge_3','preset_step_2','preset_step_3'],
    ]);
    expect(validateTextWorkflow(plan.graph)).toBeNull();
    expect(serializeDraft(destination)).toBe(before);expect(serializeDraft(source)).toBe(original);
    expect(serializeDraft(plan.graph)).not.toMatch(/source0|source1|source2|presetDiagram|presetReference/);
    const history=createHistory(destination);
    const edited=workflowReducer(history,{type:'replace',graph:plan.graph});
    expect(edited.past).toHaveLength(1);
    expect(serializeDraft(workflowReducer(edited,{type:'undo'}).present)).toBe(before);
    expect(serializeDraft(workflowReducer(workflowReducer(edited,{type:'undo'}),{type:'redo'}).present))
      .toBe(serializeDraft(plan.graph));
  });

  it('accepts root-only destinations, preserves exact filter literals and excludes non-text or named condition outputs',()=>{
    const root=chain([]);
    const source=chain(['FilterLines','CreateSlug'],'source');source.nodes[1].data.filterLiteral=' [x].* ';
    const plan=preparePresetInsertion(root,source,'n0',serializeDraft(root));
    if(!('graph' in plan))throw Error(plan.message);
    expect(plan.graph.nodes[1].data.filterLiteral).toBe(' [x].* ');
    expect(validateTextWorkflow(plan.graph)).toBeNull();
    expect(presetInsertionAnchors(chain(['ToolCall'])).map(x=>x.id)).toEqual(['n0']);
    const conditional=condition();
    expect(presetInsertionAnchors(conditional).map(x=>x.id)).toEqual(['n0','n2','n3']);
    expect(preparePresetInsertion(conditional,source,'n1',serializeDraft(conditional))).toMatchObject({ok:false});
    expect(preparePresetInsertion(root,source,'missing',serializeDraft(root))).toMatchObject({ok:false});
    const counted=chain(['ToolCall']);
    expect(preparePresetInsertion(counted,source,'n1',serializeDraft(counted))).toMatchObject({ok:false});
  });

  it('rejects stale anchor observations, invalid destination wiring, over-budget combinations and non-linear presets',()=>{
    const destination=chain(['NormalizeWhitespace']),source=repeat(4,true),observed=serializeDraft(destination);
    destination.nodes[1].data.label='Edited';
    expect(preparePresetInsertion(destination,source,'n1',observed)).toMatchObject({
      ok:false,message:expect.stringContaining('open diagram changed'),
    });
    const invalid=chain(['NormalizeWhitespace']);invalid.edges=[];
    expect(preparePresetInsertion(invalid,source,'n1',serializeDraft(invalid))).toMatchObject({
      ok:false,message:expect.stringContaining('Finish the open diagram'),
    });
    const full=chain(['Loop']);full.nodes[1].data.repeatCount=4; // 3 + (3 append + 1 count) = 7.
    expect(preparePresetInsertion(full,source,'n1',serializeDraft(full))).toMatchObject({
      ok:false,message:expect.stringContaining('at most 6'),
    });
    const fork=chain(['NormalizeWhitespace','CreateSlug']);fork.edges[1].source='n0';
    for(const diagram of [fork,condition(),joined(),chain(['SubWorkflow']),chain(['Loop']),chain(['Parallel']),chain([])]){
      expect(inspectPresetChain(diagram)).toMatchObject({ok:false});
      expect(preparePresetInsertion(destination,diagram,'n1',serializeDraft(destination))).toMatchObject({ok:false});
    }
  });

  it('uses an exact current preset snapshot; later edits/removal never change inserted nodes or grant execution',async()=>{
    const s=storage(),destination=chain(['NormalizeWhitespace']);
    const saved=saveWorkflowPreset(s,loadPresetInventory(s),'Repeat and count',repeat(3,true));
    const selected=openWorkflowPreset(s,saved,'Repeat and count');
    const tools=vi.spyOn(globalRegistry,'execute');
    const requests:Array<[PermissionRequest,(r:PermissionResponse)=>void]>=[];
    let deny=true;
    const onRequest=(req:PermissionRequest,respond:(r:PermissionResponse)=>void)=>{
      requests.push([req,respond]);
      expect(req.onceOnly).toBe(true);
      respond({granted:!(deny&&req.actionDescription.includes('Copy 3 of 3.')),scope:'once'});
    };
    permissionManager.on('request',onRequest);
    try{
      const plan=preparePresetInsertion(destination,selected,'n1',serializeDraft(destination));
      if(!('graph' in plan))throw Error(plan.message);
      const removed=removeWorkflowPreset(s,saved,'Repeat and count');
      const newer=saveWorkflowPreset(s,removed,'Repeat and count',repeat(2,true));
      expect(()=>openWorkflowPreset(s,saved,'Repeat and count')).toThrow('Saved presets changed');
      expect(openWorkflowPreset(s,newer,'Repeat and count').nodes[1].data.repeatCount).toBe(2);
      expect(plan.graph.nodes.find(n=>n.type==='Loop')?.data.repeatCount).toBe(3);
      expect(tools).not.toHaveBeenCalled();expect(requests).toHaveLength(0);
      // Only an explicit manual Run sees the visible copied steps.
      const denied=await startTextWorkflow(plan.graph,'  two   words ').outcome;
      expect(denied).toMatchObject({status:'failed',message:expect.stringContaining('was denied')});
      expect(requests.map(([req])=>req.toolName)).toEqual(['Workflow.normalizeWhitespace','Workflow.appendRepeatCopy','Workflow.appendRepeatCopy']);
      const stale=requests[2],oldSignal=stale[0].signal;stale[1]({granted:true,scope:'always'});
      requests.length=0;deny=false;
      await expect(startTextWorkflow(plan.graph,'  two   words ').outcome).resolves.toEqual({status:'done',words:6});
      expect(requests.map(([req])=>req.toolName)).toEqual([
        'Workflow.normalizeWhitespace','Workflow.appendRepeatCopy','Workflow.appendRepeatCopy','Utility.wordCount',
      ]);
      expect(requests.every(([req])=>req.signal!==oldSignal)).toBe(true);
      expect(s.getItem(WORKFLOW_PRESETS_KEY)).toBe(newer.raw);
    }finally{permissionManager.off('request',onRequest);tools.mockRestore();}
  });

  it('the optional installed-workflow fixture uses actual local execution, exact prompt sequence, denial, stop and changed-input results',async()=>{
    // Match the deliberately small fixture in workflow_native_cases.py. This
    // runs product code and scoped registry permissions locally, but is not
    // evidence that the installed WebKit UI itself has accepted the case.
    const source:WorkflowGraph={nodes:[
      {id:'sourceRoot',type:'UserMessage',position:{x:250,y:50},data:{label:'UserMessage'}},
      {id:'sourceRepeat',type:'Loop',position:{x:250,y:180},data:{label:'Loop',repeatCount:3}},
      {id:'sourceCount',type:'ToolCall',position:{x:250,y:310},data:{label:'ToolCall'}},
    ],edges:[{id:'edge0',source:'sourceRoot',target:'sourceRepeat'},{id:'edge1',source:'sourceRepeat',target:'sourceCount'}]};
    const target:WorkflowGraph={nodes:[
      {id:'input',type:'UserMessage',position:{x:250,y:50},data:{label:'UserMessage'}},
      {id:'normalize',type:'NormalizeWhitespace',position:{x:250,y:180},data:{label:'NormalizeWhitespace'}},
    ],edges:[{id:'edge0',source:'input',target:'normalize'}]};
    const s=storage(),saved=saveWorkflowPreset(s,loadPresetInventory(s),'Native workflow fixture',source);
    const actual=openWorkflowPreset(s,saved,'Native workflow fixture');
    const plan=preparePresetInsertion(target,actual,'normalize',serializeDraft(target));
    if(!('graph' in plan)) throw Error(plan.message);
    expect(plan.insertedSteps).toBe(2);expect(plan.insertedOperations).toBe(3);
    expect(plan.graph.nodes.map(n=>n.type)).toEqual(['UserMessage','NormalizeWhitespace','Loop','ToolCall']);
    expect(plan.graph.nodes.slice(0,2).map(n=>n.id)).toEqual(['input','normalize']);
    expect(plan.graph.nodes.slice(2).every(n=>!source.nodes.some(old=>old.id===n.id))).toBe(true);
    const operations=['Workflow.normalizeWhitespace','Workflow.appendRepeatCopy','Workflow.appendRepeatCopy','Utility.wordCount'];
    const cases=[
      {input:'  alpha   native-run-canary ',decisions:['allow','allow','deny'],expected:{status:'failed',message:'Operation 3 (Repeat text (fixed count): copy 3 of 3) was denied. The workflow stopped without a final result.'}},
      {input:'  alpha   native-run-canary ',decisions:['allow','stop'],expected:{status:'cancelled'}},
      {input:'  alpha   native-run-canary ',decisions:['allow','allow','allow','allow'],expected:{status:'done',words:6}},
      {input:' one   two   fresh-native-run-canary ',decisions:['allow','allow','allow','allow'],expected:{status:'done',words:9}},
    ];
    const fetch=vi.spyOn(globalThis,'fetch');
    try{
      for(const fixture of cases){
        const requests:PermissionRequest[]=[];
        const respond=(req:PermissionRequest,reply:(result:PermissionResponse)=>void)=>{
          const index=requests.length;requests.push(req);
          const choice=fixture.decisions[index];
          if(choice==='stop'){stopTextWorkflow(req.signal);return;}
          reply({granted:choice==='allow',scope:'once'});
        };
        permissionManager.on('request',respond);
        try{
          await expect(startTextWorkflow(plan.graph,fixture.input).outcome).resolves.toEqual(fixture.expected);
          expect(requests.map(req=>req.toolName)).toEqual(operations.slice(0,fixture.decisions.length));
          expect(requests.every(req=>req.onceOnly&&req.actionDescription.includes('No text is sent to a model.')&&!req.actionDescription.includes('native-run-canary'))).toBe(true);
          expect(requests[1].actionDescription).toContain('Copy 2 of 3.');
          if(requests.length>=3)expect(requests[2].actionDescription).toContain('Copy 3 of 3.');
        }finally{permissionManager.off('request',respond);}
      }
      expect(s.getItem(WORKFLOW_PRESETS_KEY)).toBe(saved.raw);
      expect(serializeDraft(plan.graph)).not.toContain('native-run-canary');
      expect(fetch).not.toHaveBeenCalled();
    }finally{fetch.mockRestore();}
  });

  it('preserves the existing exclusive branch guard: inserted repeat runs only on the selected path',async()=>{
    const destination=condition(),source=repeat(2);
    const plan=preparePresetInsertion(destination,source,'n2',serializeDraft(destination));
    if(!('graph' in plan))throw Error(plan.message);
    const calls:string[]=[];
    const approve=(req:PermissionRequest,respond:(r:PermissionResponse)=>void)=>{
      calls.push(req.toolName);expect(req.onceOnly).toBe(true);respond({granted:true,scope:'once'});
    };
    permissionManager.on('request',approve);
    try{
      await expect(startTextWorkflow(plan.graph,'urgent  note').outcome).resolves.toEqual({
        status:'text',output:'urgent note\nurgent note',condition:{selected:'match',skippedSteps:1},
      });
      expect(calls).toEqual(['Workflow.containsLiteral','Workflow.normalizeWhitespace','Workflow.appendRepeatCopy']);
      calls.length=0;
      await expect(startTextWorkflow(plan.graph,'URGENT note').outcome).resolves.toEqual({
        status:'text',output:'urgent-note',condition:{selected:'otherwise',skippedSteps:2},
      });
      expect(calls).toEqual(['Workflow.containsLiteral','Utility.slugify']);
    }finally{permissionManager.off('request',approve);}
  });
});
