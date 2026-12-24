import { describe, expect, it, vi } from 'vitest';
import {
  WORKFLOW_PRESETS_KEY, MAX_WORKFLOW_PRESETS, MAX_PRESET_LIBRARY_BYTES,
  loadPresetInventory, saveWorkflowPreset, openWorkflowPreset, removeWorkflowPreset, validatePresetName,
} from '../../src/components/workflows/workflowPresets';
import { WORKFLOW_DRAFT_KEY, sampleGraph, serializeDraft, type WorkflowGraph } from '../../src/components/workflows/workflowDraft';
import { startTextWorkflow, validateTextWorkflow } from '../../src/components/workflows/textWorkflow';
import { permissionManager, type PermissionRequest, type PermissionResponse } from '../../src/agent-core/security/permissions';
import { globalRegistry } from '../../src/tools/registry';

function storage(raw:string|null=null){
  const map=new Map<string,string>([
    [WORKFLOW_DRAFT_KEY,serializeDraft(sampleGraph)],['unrelated','keep'],
  ]);
  if(raw!==null)map.set(WORKFLOW_PRESETS_KEY,raw);
  return{
    getItem:vi.fn((key:string)=>map.get(key)??null),
    setItem:vi.fn((key:string,value:string)=>{map.set(key,value);}),
    external:(value:string|null)=>{if(value===null)map.delete(WORKFLOW_PRESETS_KEY);else map.set(WORKFLOW_PRESETS_KEY,value);},
  };
}
function repeatGraph(count?:number):WorkflowGraph{
  const graph=structuredClone(sampleGraph);
  graph.nodes[1].type='Loop';
  graph.nodes[1].data=count===undefined?{label:'Old Loop'}:{label:'Repeat',repeatCount:count};
  return graph;
}

describe('bounded inert local workflow preset library',()=>{
  it('stores separate exact named copies, strips runtime/hidden fields, and never changes the current saved draft',()=>{
    const s=storage(),draft=s.getItem(WORKFLOW_DRAFT_KEY);
    const original=structuredClone(sampleGraph) as WorkflowGraph&{runText:string;result:string;approvals:string};
    original.runText='private-run-canary';original.result='private-result-canary';original.approvals='private-approval-canary';
    Object.assign(original.nodes[0].data,{command:'private-hidden-canary'});
    const initial=loadPresetInventory(s);
    expect(initial.entries).toEqual([]);
    const first=saveWorkflowPreset(s,initial,'  Count words  ',original);
    const second=saveWorkflowPreset(s,first,'اردو 👩‍💻',repeatGraph(3));
    expect(second.entries.map(entry=>entry.name)).toEqual(['Count words','اردو 👩‍💻']);
    expect(second.raw).not.toMatch(/private-run-canary|private-result-canary|private-approval-canary|private-hidden-canary/);
    expect(s.getItem(WORKFLOW_DRAFT_KEY)).toBe(draft);
    expect(s.getItem('unrelated')).toBe('keep');
    expect(s.setItem.mock.calls.every(([key])=>key===WORKFLOW_PRESETS_KEY)).toBe(true);
    const loaded=openWorkflowPreset(s,second,'اردو 👩‍💻');
    expect(serializeDraft(loaded)).toBe(serializeDraft(repeatGraph(3)));
    loaded.nodes[1].data.repeatCount=4;
    expect(openWorkflowPreset(s,second,'اردو 👩‍💻').nodes[1].data.repeatCount).toBe(3);
    expect(loadPresetInventory(s)).toEqual(second);
  });

  it('allows legacy incomplete and diagram-only presets as inert data rather than pretending they can run',()=>{
    const s=storage();
    const first=saveWorkflowPreset(s,loadPresetInventory(s),'Older Loop',repeatGraph());
    const legacy=openWorkflowPreset(s,first,'Older Loop');
    expect(legacy.nodes[1].data.repeatCount).toBeUndefined();
    expect(validateTextWorkflow(legacy)).toMatch(/Configure each Repeat text/);
    const parallel=structuredClone(sampleGraph);parallel.nodes[1].type='Parallel';
    const second=saveWorkflowPreset(s,first,'Diagram only',parallel);
    expect(validateTextWorkflow(openWorkflowPreset(s,second,'Diagram only'))).toMatch(/unsupported steps/);
    expect(s.getItem(WORKFLOW_DRAFT_KEY)).toBe(serializeDraft(sampleGraph));
  });

  it('rejects duplicate Unicode-normalized identities, invalid names and ninth entry without overwriting anything',()=>{
    const s=storage();
    let view=saveWorkflowPreset(s,loadPresetInventory(s),'Café',sampleGraph);
    const raw=view.raw;
    expect(()=>saveWorkflowPreset(s,view,'CAFE\u0301',repeatGraph(2))).toThrow('already exists');
    expect(s.getItem(WORKFLOW_PRESETS_KEY)).toBe(raw);
    for(const invalid of ['', ' ', 'bad\nname','bad\u200f name','x'.repeat(61),null]){
      expect(()=>validatePresetName(invalid)).toThrow('preset name');
    }
    for(let n=1;n<MAX_WORKFLOW_PRESETS;n++)view=saveWorkflowPreset(s,view,'Preset '+n,sampleGraph);
    expect(view.entries).toHaveLength(MAX_WORKFLOW_PRESETS);
    const full=view.raw;
    expect(()=>saveWorkflowPreset(s,view,'Ninth',sampleGraph)).toThrow('at most 8');
    expect(s.getItem(WORKFLOW_PRESETS_KEY)).toBe(full);
    const removed=removeWorkflowPreset(s,view,'Preset 1');
    expect(removed.entries).toHaveLength(MAX_WORKFLOW_PRESETS-1);
    expect(saveWorkflowPreset(s,removed,'Replacement',repeatGraph(2)).entries).toHaveLength(MAX_WORKFLOW_PRESETS);
  });

  it('bounds combined UTF-8 library size and refuses a further large diagram without touching the existing library',()=>{
    const nodes:WorkflowGraph['nodes']=Array.from({length:64},(_,i)=>({
      id:'node_'+i+'_'+ 'x'.repeat(117),type:i?'NormalizeWhitespace':'UserMessage',position:{x:i,y:i},data:{label:'雪'.repeat(256)}
    }));
    const edges:WorkflowGraph['edges']=Array.from({length:128},(_,i)=>({
      id:'edge_'+i+'_'+ 'e'.repeat(117),source:nodes[i%63].id,target:nodes[i%63+1].id,
      sourceHandle:'s'.repeat(128),targetHandle:'t'.repeat(128),
    }));
    const graph={nodes,edges},s=storage();
    let view=loadPresetInventory(s),rejected=false;
    for(let i=0;i<MAX_WORKFLOW_PRESETS;i++){
      const before=view.raw;
      try{view=saveWorkflowPreset(s,view,'Large '+i,graph);}
      catch(error){
        expect(String(error)).toContain('512 KiB');
        expect(s.getItem(WORKFLOW_PRESETS_KEY)).toBe(before);
        rejected=true;break;
      }
    }
    expect(rejected).toBe(true);
    expect(view.entries.length).toBeGreaterThan(0);expect(view.entries.length).toBeLessThan(MAX_WORKFLOW_PRESETS);
    expect(new TextEncoder().encode(view.raw!).byteLength).toBeLessThanOrEqual(MAX_PRESET_LIBRARY_BYTES);
  });

  it('preserves newer, unreadable and differently versioned stored metadata across stale Save/Load/Remove',()=>{
    const s=storage();
    const prior=saveWorkflowPreset(s,loadPresetInventory(s),'First',sampleGraph);
    const otherStore=storage();
    const newer=saveWorkflowPreset(otherStore,loadPresetInventory(otherStore),'Other',repeatGraph(4));
    s.external(newer.raw);
    s.setItem.mockClear();
    expect(()=>saveWorkflowPreset(s,prior,'Stale copy',sampleGraph)).toThrow('Saved presets changed');
    expect(()=>openWorkflowPreset(s,prior,'First')).toThrow('Saved presets changed');
    expect(()=>removeWorkflowPreset(s,prior,'First')).toThrow('Saved presets changed');
    expect(s.setItem).not.toHaveBeenCalled();expect(s.getItem(WORKFLOW_PRESETS_KEY)).toBe(newer.raw);
    s.external(null);
    expect(()=>saveWorkflowPreset(s,prior,'Stale after clear',sampleGraph)).toThrow('Saved presets changed');
    expect(s.setItem).not.toHaveBeenCalled();
    s.external(newer.raw);
    const observed=loadPresetInventory(s);
    expect(saveWorkflowPreset(s,observed,'New copy',sampleGraph).entries.map(x=>x.name)).toEqual(['Other','New copy']);
    for(const raw of [
      '{"version":2,"private":"future-preset-canary"}',
      '{"version":1,"entries":[{"name":"x","diagram":"{invalid"}]}',
      JSON.stringify({version:1,entries:[{name:'x',diagram:JSON.stringify({version:2,nodes:[],edges:[]})}]}),
      JSON.stringify({version:1,entries:[{name:'x',diagram:serializeDraft(sampleGraph),runtime:'private-canary'}]}),
      JSON.stringify({version:1,entries:[{name:'x',diagram:serializeDraft(sampleGraph)},{name:'X',diagram:serializeDraft(sampleGraph)}]}),
      ' '.repeat(MAX_PRESET_LIBRARY_BYTES+1),
    ]){
      s.external(raw);s.setItem.mockClear();
      expect(()=>loadPresetInventory(s)).toThrow(/Existing storage was not changed|existing storage was not changed/);
      expect(()=>saveWorkflowPreset(s,{raw,entries:[]},'attempt',sampleGraph)).toThrow();
      expect(()=>openWorkflowPreset(s,{raw,entries:[]},'x')).toThrow();
      expect(()=>removeWorkflowPreset(s,{raw,entries:[]},'x')).toThrow();
      expect(s.getItem(WORKFLOW_PRESETS_KEY)).toBe(raw);expect(s.setItem).not.toHaveBeenCalled();
    }
  });

  it('rechecks again after preparing new metadata and before the final write',()=>{
    const s=storage(),observed=loadPresetInventory(s);
    const replacement=JSON.stringify({version:1,entries:[{name:'Other window',diagram:serializeDraft(sampleGraph)}]});
    const actual=s.getItem.getMockImplementation()!;
    let reads=0;
    s.getItem.mockImplementation(key=>{
      if(key===WORKFLOW_PRESETS_KEY&&++reads===2)s.external(replacement);
      return actual(key);
    });
    expect(()=>saveWorkflowPreset(s,observed,'Stale',repeatGraph(2))).toThrow('Saved presets changed');
    expect(s.getItem(WORKFLOW_PRESETS_KEY)).toBe(replacement);
    expect(s.setItem).not.toHaveBeenCalled();
  });

  it('requires an explicit manual Run and fresh approval after loading a local preset; save/open never execute',async()=>{
    const s=storage(),execute=vi.spyOn(globalRegistry,'execute');
    const requests:Array<PermissionRequest>=[];
    const approve=(req:PermissionRequest,respond:(res:PermissionResponse)=>void)=>{
      requests.push(req);expect(req.onceOnly).toBe(true);respond({granted:true,scope:'once'});
    };
    permissionManager.on('request',approve);
    try{
      const view=saveWorkflowPreset(s,loadPresetInventory(s),'Repeat twice',repeatGraph(2));
      const loaded=openWorkflowPreset(s,view,'Repeat twice');
      expect(execute).not.toHaveBeenCalled();expect(requests).toHaveLength(0);
      for(let i=0;i<2;i++){
        await expect(startTextWorkflow(loaded,'safe words').outcome).resolves.toEqual({status:'text',output:'safe words\nsafe words'});
      }
      expect(requests.map(req=>req.toolName)).toEqual(['Workflow.appendRepeatCopy','Workflow.appendRepeatCopy']);
      expect(requests[0].signal).not.toBe(requests[1].signal);
      expect(execute).toHaveBeenCalledTimes(2);
      expect(s.getItem(WORKFLOW_DRAFT_KEY)).toBe(serializeDraft(sampleGraph));
      expect(s.getItem(WORKFLOW_PRESETS_KEY)).toBe(view.raw);
    }finally{permissionManager.off('request',approve);execute.mockRestore();}
  });
});
