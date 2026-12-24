import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { permissionManager } from '../../src/agent-core/security/permissions';
import { globalRegistry } from '../../src/tools/registry';
import {
  decodeDraft, loadStoredDraft, saveStoredDraft, clearUnreadableDraft, serializeDraft,
  MAX_DRAFT_BYTES, MAX_DRAFT_NODES, MAX_DRAFT_EDGES, MAX_DRAFT_POSITION, WORKFLOW_DRAFT_KEY,
  type WorkflowGraph, type WorkflowNodeKind,
} from '../../src/components/workflows/workflowDraft';
import { readWorkflowTransfer, writeWorkflowTransfer } from '../../src/components/workflows/workflowTransfer';
import { MAX_WORKFLOW_STEPS, validateTextWorkflow } from '../../src/components/workflows/textWorkflow';

/**
 * Deterministic synthetic validator/parser corpus, not live model, tool or native
 * tests. Each generated graph is built from a known acyclic topology; the
 * independent oracle is construction + the approved six-operation budget.
 * Mutations are targeted and either violate only runnable wiring (still an
 * inert valid diagram), or violate the stored/imported schema itself.
 * No 100k Vitest declarations, retained generated corpus, or tool execution.
 */
const SEED = 0x7ce9d3b1;
const PLANNED_LIMIT = 6;
const BASE_CASES = 25_200;
const MUTATIONS_PER_KIND = 3_600;
const STORAGE_CASES_PER_KIND = 1_800;
type Template = 'tree' | 'condition' | 'join';
type WNode = WorkflowGraph['nodes'][number];

class Random {
  private state: number;
  constructor(id: number) { this.state = (SEED ^ Math.imul(id + 1, 0x9e3779b9)) >>> 0 || 1; }
  next() {
    let x = this.state;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.state = x >>> 0;
    return this.state;
  }
  int(max: number) { return this.next() % max; }
  pick<T>(values: readonly T[]): T { return values[this.int(values.length)]; }
  shuffle<T>(values: T[]): void {
    for (let i=values.length-1;i>0;i--) {
      const j=this.int(i+1); [values[i],values[j]]=[values[j],values[i]];
    }
  }
}

function check(ok: unknown, id: number, category: string, invariant: string): asserts ok {
  if (!ok) throw Error('Workflow generated case '+id+' ('+category+'), seed '+SEED.toString(16)+': '+invariant);
}

const kinds = ['NormalizeWhitespace','TrimNonblankLines','DeduplicateLines','FilterLines','CreateSlug','Loop'] as const;
const literals = ['urgent','  [x].* ', 'لفظ 👩‍💻', 'é', ' ', 'A'] as const;
const templateTypes: readonly Template[] = ['tree','condition','join'];

function graphFor(id: number, template: Template, exactWithinBudget = false, shape?: 'chain' | 'fork'): WorkflowGraph {
  const rng = new Random(id);
  const graph: WorkflowGraph = {nodes:[],edges:[]};
  const add = (type: WorkflowNodeKind): WNode => {
    const index=graph.nodes.length;
    // Randomized ID ordering (not insertion order), still unique and persisted-safe.
    const node: WNode = {id:'n_'+rng.next().toString(36)+'_'+id.toString(36)+'_'+index,
      type, position:{x:rng.int(2001)-1000+(rng.int(4)/4),y:rng.int(1201)-600},
      data:{label:type+' '+id.toString(36)+' '+index}};
    if(type==='Loop')node.data.repeatCount=exactWithinBudget?2:2+rng.int(3);
    if(type==='FilterLines')node.data.filterLiteral=rng.pick(literals);
    if(type==='Condition')node.data.conditionLiteral=rng.pick(literals);
    graph.nodes.push(node);
    return node;
  };
  const edge=(source:WNode,target:WNode,sourceHandle:string|null=null,targetHandle:string|null=null)=>{
    graph.edges.push({id:'e_'+id.toString(36)+'_'+graph.edges.length,source:source.id,target:target.id,
      sourceHandle,targetHandle,animated:rng.int(2)===0});
  };
  const text=()=>add(rng.pick(kinds));
  const root=add('UserMessage');
  if(template==='tree'){
    const count=2+rng.int(5);
    for(let i=0;i<count;i++){
      // The construction always connects an earlier text-producing parent.
      const parent=shape==='chain'?graph.nodes.at(-1)!:shape==='fork'?root:rng.pick(graph.nodes);
      edge(parent,text());
    }
  }else if(template==='condition'){
    const condition=add('Condition');edge(root,condition);
    const match=text(),otherwise=text();
    edge(condition,match,'match');edge(condition,otherwise,'otherwise');
    const parents=[root,match,otherwise];
    for(let i=0,n=rng.int(4);i<n;i++){
      const parent=rng.pick(parents),child=text();edge(parent,child);parents.push(child);
    }
  }else{
    // Two distinct, connected text-only chains before an explicit ordered Join.
    let first=text(),second=text();edge(root,first);edge(root,second);
    for(let i=0,n=rng.int(3);i<n;i++){
      const next=text();
      if(rng.int(2)){edge(first,next);first=next;}else{edge(second,next);second=next;}
    }
    const join=add('JoinText');edge(first,join,null,'first');edge(second,join,null,'second');
    if(graph.nodes.length<PLANNED_LIMIT+1&&rng.int(2))edge(join,text());
  }

  // Only actual leaves may become counts. Do not mutate condition/join
  // structure or a designated repeat; this keeps the independent oracle simple.
  for(const node of graph.nodes){
    if(node.type!=='UserMessage'&&node.type!=='Condition'&&node.type!=='JoinText'&&node.type!=='Loop'&&
       !graph.edges.some(e=>e.source===node.id)&&rng.int(3)===0){
      node.type='ToolCall';node.data={label:'Word count '+id.toString(36)};
    }
  }
  rng.shuffle(graph.nodes);rng.shuffle(graph.edges);
  return graph;
}

function plannedCost(graph: WorkflowGraph): number {
  // The topology constructors guarantee one root, reachability, non-count
  // parents, valid ports, and no cycles. Only this independent cost may fail.
  return graph.nodes.reduce((n,node)=>n+(node.type==='UserMessage'?0:node.type==='Loop'?node.data.repeatCount!-1:1),0);
}
const rawDiagram=(graph:WorkflowGraph)=>JSON.stringify({version:1,nodes:graph.nodes,edges:graph.edges});
const rootId=(graph:WorkflowGraph)=>graph.nodes.find(n=>n.type==='UserMessage')!.id;
const rootEdge=(graph:WorkflowGraph)=>graph.edges.find(e=>e.source===rootId(graph))!;
function addEdge(graph:WorkflowGraph,source:string,target:string,id:number){
  graph.edges.push({id:'mutation_'+id.toString(36),source,target,sourceHandle:null,targetHandle:null});
}

// These are independent, deliberate invalidations, not arbitrary bit flips
// with assumed rejection. Stored diagrams may represent invalid executable
// wiring, but must never be runnable after import.
const mutationKinds = [
  'duplicate-node','duplicate-edge','dangling','cycle','root-incoming','wrong-source-port','wrong-target-port',
  'duplicate-arrow','implicit-join','count-parent','condition-port','join-port','bad-repeat','foreign-config',
] as const;
type MutationKind = typeof mutationKinds[number];

function mutation(id:number,kind:MutationKind): {graph:WorkflowGraph;parserAccepts:boolean}{
  const rng=new Random(id+900_000);
  const template:Template=kind==='condition-port'?'condition':kind==='join-port'?'join':
    ['cycle','count-parent','implicit-join'].includes(kind)?'tree':rng.pick(templateTypes);
  const shape=kind==='cycle'||kind==='count-parent'?'chain':kind==='implicit-join'?'fork':undefined;
  const graph=graphFor(id,template,true,shape);
  check(validateTextWorkflow(graph)===null,id,kind,'unmodified bounded construction must be runnable');
  const root=rootId(graph), first=rootEdge(graph);
  let parserAccepts=true;
  switch(kind){
    case 'duplicate-node':
      graph.nodes.push(structuredClone(rng.pick(graph.nodes)));parserAccepts=false;break;
    case 'duplicate-edge':
      graph.edges[1].id=graph.edges[0].id;parserAccepts=false;break;
    case 'dangling':
      first.source='missing_'+id.toString(36);parserAccepts=false;break;
    case 'cycle': {
      // Same edge count: change the root-to-first edge into descendant-to-first
      // on a known chain, producing an unreachable cycle without a root port.
      const next=graph.edges.find(e=>e.source===first.target)!;
      first.source=next.target;
      break;
    }
    case 'root-incoming':
      addEdge(graph,first.target,root,id);break;
    case 'wrong-source-port':
      first.sourceHandle='unexpected';break;
    case 'wrong-target-port':
      first.targetHandle='first';break;
    case 'duplicate-arrow':
      graph.edges.push({...first,id:'duplicate_'+id.toString(36)});break;
    case 'implicit-join': {
      const second=graph.edges.find(e=>e.source===root&&e.target!==first.target)!;
      // Force the new parent to be text-producing if the generator made it a leaf count.
      const parent=graph.nodes.find(n=>n.id===second.target)!;
      if(parent.type==='ToolCall'){parent.type='NormalizeWhitespace';parent.data={label:'Ordinary parent'};}
      addEdge(graph,second.target,first.target,id);break;
    }
    case 'count-parent': {
      const node=graph.nodes.find(n=>n.id===first.target)!;
      node.type='ToolCall';node.data={label:'Invalid nonterminal count'};break;
    }
    case 'condition-port': {
      const condition=graph.nodes.find(n=>n.type==='Condition')!;
      graph.edges.find(e=>e.source===condition.id&&e.sourceHandle==='otherwise')!.sourceHandle='match';
      break;
    }
    case 'join-port': {
      const join=graph.nodes.find(n=>n.type==='JoinText')!;
      graph.edges.find(e=>e.target===join.id&&e.targetHandle==='second')!.targetHandle='first';
      break;
    }
    case 'bad-repeat': {
      const node=graph.nodes.find(n=>n.id===first.target)!;
      node.type='Loop';node.data={label:'Invalid repeat',repeatCount:rng.pick([0,1,5,2.5,-1])};
      parserAccepts=false;break;
    }
    case 'foreign-config':
      graph.nodes.find(n=>n.id===root)!.data.repeatCount=2;parserAccepts=false;break;
  }
  return {graph,parserAccepts};
}

const storageKinds = [
  'unknown-top','unknown-node','unknown-data','future-version','malformed-version','invalid-node-id','invalid-edge-id',
  'invalid-position','invalid-label','invalid-literal','invalid-repeat','legacy-repeat','unsupported-kind','invalid-handle',
] as const;
type StorageKind=typeof storageKinds[number];

function storedInput(id:number,kind:StorageKind):{raw:string;accepts:boolean;incompatible:boolean}{
  const rng=new Random(id+1_000_000);
  const graph=graphFor(id,rng.pick(templateTypes),true);
  const saved=JSON.parse(serializeDraft(graph));
  const root=saved.nodes.find((n:WNode)=>n.type==='UserMessage');
  const other=saved.nodes.find((n:WNode)=>n.type!=='UserMessage');
  let accepts=false,incompatible=false;
  switch(kind){
    case 'unknown-top':saved[rng.pick(['autorun','schedule','runText','result'])]='not an instruction';break;
    case 'unknown-node':other[rng.pick(['onClick','command','runtime','plugin'])]='never execute';break;
    case 'unknown-data':other.data[rng.pick(['loopBody','script','tool','endpoint'])]='never execute';break;
    case 'future-version':saved.version=rng.pick([0,2,3,2030,Number.MAX_SAFE_INTEGER]);saved.opaque='future fixture';incompatible=true;break;
    case 'malformed-version':saved.version=rng.pick([null,'1','2',-1,2.5,true]);break;
    case 'invalid-node-id':root.id=rng.pick(['','bad space','x"]','z'.repeat(129)]);break;
    case 'invalid-edge-id':saved.edges[0].id=rng.pick(['','bad space','x"]','z'.repeat(129)]);break;
    case 'invalid-position':
      other.position=rng.pick([{x:MAX_DRAFT_POSITION+1,y:0},{x:0,y:-MAX_DRAFT_POSITION-1},{x:0,y:0,z:0},{x:null,y:0}]);break;
    case 'invalid-label':other.data.label=rng.pick(['bad\u0000label','bad\nlabel','z'.repeat(257)]);break;
    case 'invalid-literal':
      other.type='FilterLines';other.data={label:'Invalid literal',filterLiteral:rng.pick([null,4,'x\nz','x\u061cz','x'.repeat(129)])};break;
    case 'invalid-repeat':
      other.type='Loop';other.data={label:'Invalid repeat',repeatCount:rng.pick([null,'3',true,0,1,5,2.5])};break;
    case 'legacy-repeat':
      other.type='Loop';other.data={label:'Old Loop'};accepts=true;break;
    case 'unsupported-kind':
      other.type=rng.pick(['Parallel','SubWorkflow','Shell','Network']);other.data={label:'Inert or unsupported'};
      accepts=other.type==='Parallel'||other.type==='SubWorkflow';break;
    case 'invalid-handle':saved.edges[0].targetHandle=rng.pick(['bad space','x"]','z'.repeat(129)]);break;
  }
  return {raw:JSON.stringify(saved),accepts,incompatible};
}

function fakeStorage(raw:string){
  let value:string|null=raw,writes=0,removes=0;
  return{
    getItem:(key:string)=>key===WORKFLOW_DRAFT_KEY?value:null,
    setItem:(key:string,next:string)=>{if(key===WORKFLOW_DRAFT_KEY){writes++;value=next;}},
    removeItem:(key:string)=>{if(key===WORKFLOW_DRAFT_KEY){removes++;value=null;}},
    snapshot:()=>({value,writes,removes}),
  };
}

describe('deterministic bounded local workflow generated corpus',()=>{
  let fetchSpy:ReturnType<typeof vi.fn>;
  beforeEach(()=>{
    // Guard the promised scope: these tests must be pure validation and inert
    // persistence parsing, even if an implementation accidentally tries more.
    vi.spyOn(globalRegistry,'execute').mockRejectedValue(Error('Unexpected tool execution'));
    vi.spyOn(permissionManager,'checkPermission').mockResolvedValue(false);
    fetchSpy=vi.fn().mockRejectedValue(Error('Unexpected network'));
    vi.stubGlobal('fetch',fetchSpy);
  });
  afterEach(()=>{
    expect(globalRegistry.execute).not.toHaveBeenCalled();expect(permissionManager.checkPermission).not.toHaveBeenCalled();expect(fetchSpy).not.toHaveBeenCalled();
    vi.restoreAllMocks();vi.unstubAllGlobals();
  });

  it('checks 25,200 constructed tree, conditional and ordered-join plans against independent operation-budget and round-trip invariants',()=>{
    expect(MAX_WORKFLOW_STEPS).toBe(PLANNED_LIMIT);
    let accepted=0,rejected=0;
    const templateCounts:Record<Template,number>={tree:0,condition:0,join:0};
    for(let id=0;id<BASE_CASES;id++){
      const template=templateTypes[id%templateTypes.length];templateCounts[template]++;
      const graph=graphFor(id,template);
      const shouldRun=plannedCost(graph)<=PLANNED_LIMIT;
      if(shouldRun)accepted++;else rejected++;
      check((validateTextWorkflow(graph)===null)===shouldRun,id,template,'validator disagrees with construction/operation budget');
      const serialized=serializeDraft(graph),exported=writeWorkflowTransfer(graph);
      check('json' in exported,id,template,'constructed diagram rejected by transfer writer');
      const read=readWorkflowTransfer(exported.json);
      check('graph' in read,id,template,'constructed diagram rejected by transfer decoder');
      check(serializeDraft(read.graph)===serialized,id,template,'canonical round trip changed diagram/configuration');
      check((validateTextWorkflow(read.graph)===null)===shouldRun,id,template,'restored plan changed runnable classification');
    }
    expect(templateCounts).toEqual({tree:8_400,condition:8_400,join:8_400});
    expect(accepted+rejected).toBe(BASE_CASES);
    expect(accepted).toBeGreaterThan(0);expect(rejected).toBeGreaterThan(0);
  },60_000);

  it('checks 50,400 targeted malformed DAG/port/duplicate/repeat cases starting from known runnable plans',()=>{
    let count=0,inertAccepted=0,schemaRejected=0;
    for(const kind of mutationKinds)for(let i=0;i<MUTATIONS_PER_KIND;i++){
      const id=BASE_CASES+count++;
      const {graph,parserAccepts}=mutation(id,kind);
      check(validateTextWorkflow(graph)!==null,id,kind,'invalid mutation became runnable');
      const read=readWorkflowTransfer(rawDiagram(graph));
      check(('graph' in read)===parserAccepts,id,kind,'inert diagram schema classification changed');
      if('graph' in read){
        inertAccepted++;
        check(validateTextWorkflow(read.graph)!==null,id,kind,'invalid wiring became runnable after inert import');
      }else schemaRejected++;
    }
    expect(count).toBe(50_400);
    expect(inertAccepted).toBeGreaterThan(0);expect(schemaRejected).toBeGreaterThan(0);
    expect(inertAccepted+schemaRejected).toBe(count);
  },60_000);

  it('checks 25,200 malformed saved/versioned/imported configurations and refuses to change future-version fixtures',()=>{
    let count=0,legacyOrDiagramOnly=0,future=0,rejected=0;
    for(const kind of storageKinds)for(let i=0;i<STORAGE_CASES_PER_KIND;i++){
      const id=BASE_CASES+mutationKinds.length*MUTATIONS_PER_KIND+count++;
      const {raw,accepts,incompatible}=storedInput(id,kind);
      const read=readWorkflowTransfer(raw);
      check(('graph' in read)===accepts,id,kind,'stored/imported schema classification changed');
      if('graph' in read){
        legacyOrDiagramOnly++;
        check(validateTextWorkflow(read.graph)!==null,id,kind,'legacy or diagram-only node became runnable without configuration');
      }else{
        rejected++;
        check(Boolean(read.incompatibleVersion)===incompatible,id,kind,'different-version classification changed');
        if(incompatible){
          future++;
          const storage=fakeStorage(raw),opened=loadStoredDraft(storage);
          check(opened.observation.kind==='incompatible',id,kind,'future-version storage exposed as writable fallback');
          const saved=saveStoredDraft(storage,opened.graph,opened.observation);
          const cleared=clearUnreadableDraft(storage);
          check(!saved.ok&&!cleared.ok,id,kind,'future-version recovery unexpectedly allowed replacement');
          const snapshot=storage.snapshot();
          check(snapshot.value===raw&&snapshot.writes===0&&snapshot.removes===0,id,kind,'future-version raw data was changed');
        }
      }
    }
    expect(count).toBe(25_200);
    expect(future).toBe(1_800);expect(legacyOrDiagramOnly).toBeGreaterThan(0);
    expect(legacyOrDiagramOnly+rejected).toBe(count);
  },60_000);

  it('checks 36 exact storage-byte/UTF-8 and diagram shape boundary cases',()=>{
    let count=0;
    for(let i=0;i<6;i++){
      const id=100_800+i*6;
      const graph=graphFor(id,templateTypes[i%3],true);
      const raw=serializeDraft(graph);
      const exact=raw+' '.repeat(MAX_DRAFT_BYTES-new TextEncoder().encode(raw).length);
      const atLimit=decodeDraft(exact);count++;
      check('graph' in atLimit&&serializeDraft(atLimit.graph)===raw,id,'exact-byte','exact UTF-8 limit failed');
      const beyond=decodeDraft(exact+' ');count++;
      check('message' in beyond&&beyond.message.includes('256 KiB'),id+1,'over-byte','one-byte-over payload was not rejected as size');
      const large=JSON.parse(raw);large.nodes[0].data.label='é'.repeat(Math.ceil(MAX_DRAFT_BYTES/2));
      const multi=JSON.stringify(large);count++;
      check(multi.length<MAX_DRAFT_BYTES&&new TextEncoder().encode(multi).byteLength>MAX_DRAFT_BYTES,id+2,'multibyte','bad boundary fixture');
      const multiRead=decodeDraft(multi);
      check('message' in multiRead&&multiRead.message.includes('256 KiB'),id+2,'multibyte','UTF-8 byte bound was not applied');

      const nodes:WorkflowGraph['nodes']=Array.from({length:MAX_DRAFT_NODES},(_,n)=>({
        id:'n_'+id+'_'+n,type:n===0?'UserMessage':'NormalizeWhitespace',position:{x:n,y:i},data:{label:'Bounded step'}
      }));
      const edges:WorkflowGraph['edges']=Array.from({length:MAX_DRAFT_EDGES},(_,n)=>({
        id:'e_'+id+'_'+n,source:nodes[n%(nodes.length-1)].id,target:nodes[n%(nodes.length-1)+1].id
      }));
      const bounded={nodes,edges};count++;
      const valid=readWorkflowTransfer(rawDiagram(bounded));
      check(valid.ok&&validateTextWorkflow(bounded)!==null,id+3,'shape-boundary','maximum inert diagram shape should store but not run');
      count++;
      check(!decodeDraft(rawDiagram({nodes:[...nodes,{...nodes[0],id:'extra_'+id}],edges})).ok,id+4,'node-cap','65th node was accepted');
      count++;
      check(!decodeDraft(rawDiagram({nodes,edges:[...edges,{...edges[0],id:'extra_'+id}]})).ok,id+5,'edge-cap','129th edge was accepted');
    }
    expect(count).toBe(36);
  },60_000);
});
