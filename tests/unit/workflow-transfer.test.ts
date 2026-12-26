import { describe, expect, it, vi } from 'vitest';
import { createHistory, sampleGraph, serializeDraft, workflowReducer, type WorkflowGraph,
  MAX_DRAFT_BYTES, MAX_DRAFT_EDGES, MAX_DRAFT_NODES, WORKFLOW_DRAFT_KEY,
  decodeDraft, parseDraft, loadStoredDraft, saveStoredDraft, clearUnreadableDraft, sameDraftObservation,
  nextWorkflowNodePosition, prepareManualConnection, prepareManualRemoval, MAX_DRAFT_POSITION, validDraftPosition, newWorkflowNodeData } from '../../src/components/workflows/workflowDraft';
import { MAX_TRANSFER_BYTES, readWorkflowTransfer, writeWorkflowTransfer } from '../../src/components/workflows/workflowTransfer';
import { validateTextWorkflow } from '../../src/components/workflows/textWorkflow';

const valid = () => JSON.parse(serializeDraft(sampleGraph));
const read = (value: unknown) => readWorkflowTransfer(JSON.stringify(value));
describe('bounded inert workflow transfer', () => {
  it('round-trips normalized diagram data and deliberately excludes unrelated fields', () => {
    const graph = structuredClone(sampleGraph) as WorkflowGraph & { runText: string; result: string };
    graph.runText = 'sensitive run input';
    graph.result = 'sensitive run output';
    Object.assign(graph.nodes[0], { selected: true, dragging: true, data: { label: 'Text input', apiKey: 'secret-canary' } });
    Object.assign(graph.edges[0], { sourceHandle: null, targetHandle: null, data: { secret: 'edge-canary' } });
    const result = writeWorkflowTransfer(graph);
    if (!('json' in result)) throw new Error(result.message);
    expect(result.json).not.toMatch(/sensitive run|canary|selected|dragging/);
    expect(readWorkflowTransfer(result.json)).toEqual({ ok: true, graph: validGraph() });
  });

  function validGraph() {
    const result = valid(); delete result.version; return result;
  }

  it('preserves named handles for saved diagrams without treating them as execution instructions', () => {
    const graph = valid(); graph.edges[0].targetHandle = 'first';
    const result = read(graph);
    if (!('graph' in result)) throw new Error(result.message);
    expect(result.graph.edges[0].targetHandle).toBe('first');
    expect(validateTextWorkflow(result.graph)).not.toBeNull();
    expect(writeWorkflowTransfer(result.graph).ok).toBe(true);
  });

  it('allows inert diagram-only drafts that remain blocked from execution', () => {
    const graph = valid();
    graph.nodes[1].type = 'Parallel';
    const result = read(graph);
    if (!('graph' in result)) throw new Error(result.message);
    expect(validateTextWorkflow(result.graph)).toMatch(/Remove unsupported steps/);
    expect(read({ version: 1, nodes: [], edges: [] }).ok).toBe(true);
  });

  it('preserves distinct unicode labels and valid negative or fractional layout positions', () => {
    const graph = valid(); graph.nodes[0].data.label = 'نقشہ 😃';
    graph.nodes[0].position = { x: -42.5, y: 0.3 };
    expect(read(graph).ok).toBe(true);
  });

  it.each([
    '{bad JSON', 'null', '[1,2]', '{"version":2,"nodes":[],"edges":[]}', '{"version":1,"nodes":[],"edges":[],"schedule":"always"}',
    '{"version":1,"nodes":[],"edges":[],"__proto__":{"x":1}}',
    ' '.repeat(MAX_TRANSFER_BYTES + 1), 'é'.repeat(MAX_TRANSFER_BYTES / 2 + 1),
  ])('rejects invalid or oversized raw data', raw => {
    expect(readWorkflowTransfer(raw).ok).toBe(false);
  });

  const malformed: Array<[string, (g: any) => void]> = [
    ['duplicate node ID', g => { g.nodes.push(g.nodes[0]); }],
    ['duplicate edge ID', g => { g.edges.push(g.edges[0]); }],
    ['dangling endpoint', g => { g.edges[0].source = 'missing'; }],
    ['unsupported kind', g => { g.nodes[1].type = 'Shell'; }],
    ['node field', g => { g.nodes[0].onClick = 'execute'; }],
    ['node data field', g => { g.nodes[0].data.command = 'untrusted'; }],
    ['edge field', g => { g.edges[0].data = { run: true }; }],
    ['selector metacharacter in ID', g => { g.nodes[1].id = '\"]#x'; g.edges[0].target = g.nodes[1].id; }],
    ['invalid edge ID', g => { g.edges[0].id = 'x'.repeat(129); }],
    ['invalid port', g => { g.edges[0].targetHandle = '"];junk'; }],
    ['invalid coordinate', g => { g.nodes[0].position.x = 1.2e100; }],
    ['extra position field', g => { g.nodes[0].position.z = 0; }],
    ['oversized label', g => { g.nodes[0].data.label = 'x'.repeat(257); }],
    ['control char label', g => { g.nodes[0].data.label = '\u0000'; }],
    ['nonboolean animation', g => { g.edges[0].animated = 'false'; }],
    ['oversized node array', g => { g.nodes = Array.from({ length: 65 }, (_, i) => ({ ...g.nodes[0], id: String(i) })); }],
    ['oversized edge array', g => { g.edges = Array.from({ length: 129 }, (_, i) => ({ ...g.edges[0], id: String(i) })); }],
  ];
  it.each(malformed)('rejects %s', (_name, mutate) => {
    const graph = valid(); mutate(graph);
    expect(read(graph).ok).toBe(false);
  });

  it('does not prepare an unimportable export', () => {
    const graph = structuredClone(sampleGraph); graph.nodes[0].id = 'invalid"';
    expect(writeWorkflowTransfer(graph).ok).toBe(false);
  });

  it('replaces a diagram in a single history edit and supports undo/redo', () => {
    const original = createHistory(sampleGraph);
    const replacement = structuredClone(sampleGraph);
    replacement.nodes[0].data.label = 'Imported';
    replacement.nodes[1].type = 'CreateSlug';
    const state = workflowReducer(original, { type: 'replace', graph: replacement });
    expect(state.past).toHaveLength(1);
    expect(state.present.nodes[1].type).toBe('CreateSlug');
    replacement.nodes[1].type = 'Loop';
    expect(state.present.nodes[1].type).toBe('CreateSlug');
    const reverted = workflowReducer(state, { type: 'undo' });
    expect(serializeDraft(reverted.present)).toBe(serializeDraft(sampleGraph));
    const redone = workflowReducer(reverted, { type: 'redo' });
    expect(redone.present.nodes[1].type).toBe('CreateSlug');
    expect(workflowReducer(redone, { type: 'replace', graph: redone.present }).past).toHaveLength(1);
  });
});

const stored = (raw: string | null) => {
  const values = new Map<string, string>();
  if (raw !== null) values.set(WORKFLOW_DRAFT_KEY, raw);
  values.set('unrelated-session', 'keep');
  return {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
    removeItem: vi.fn((key: string) => { values.delete(key); }),
  };
};

describe('bounded local workflow draft restore', () => {
  it('restores existing v1 drafts with optional legacy handles or animation omitted', () => {
    const raw = valid();
    delete raw.edges[0].animated; delete raw.edges[0].sourceHandle; delete raw.edges[0].targetHandle;
    const storage = stored(JSON.stringify(raw));
    const result = loadStoredDraft(storage);
    expect(result.rejected).toBe(false);
    expect(result.saved).not.toBeNull();
    expect(result.graph.edges[0]).toMatchObject({ sourceHandle: null, targetHandle: null, animated: false });
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
  });

  it('preserves current supported explicit join ports and Unicode labels', () => {
    const raw = valid();
    raw.nodes[1].type = 'JoinText';
    raw.nodes[1].data.label = 'جوڑیں 😃';
    raw.nodes[1].position = { x: -1.5, y: 0.125 };
    raw.edges[0].targetHandle = 'first';
    raw.nodes.push({ id: 'third', type: 'NormalizeWhitespace', data: { label: 'Normalize' }, position: { x: 300, y: 20 } });
    raw.edges.push({ id: 'branch', source: 'third', target: '2', targetHandle: 'second' });
    const result = loadStoredDraft(stored(JSON.stringify(raw)));
    expect(result.rejected).toBe(false);
    expect(result.graph.nodes[1].data.label).toBe('جوڑیں 😃');
    expect(result.graph.edges.map(e => e.targetHandle)).toEqual(['first','second']);
    // This is a diagram parser, not the execution preflight. No actions run.
  });

  it('allows bounded empty and diagram-only drafts without interpreting them as actions', () => {
    expect(parseDraft('{"version":1,"nodes":[],"edges":[]}')).toEqual({ nodes:[], edges:[] });
    const raw = valid(); raw.nodes[1].type = 'Loop';
    expect(loadStoredDraft(stored(JSON.stringify(raw))).graph.nodes[1].type).toBe('Loop');
  });

  it('enforces the UTF-8 byte limit before JSON parsing, including exact boundary', () => {
    const minimal = '{"version":1,"nodes":[],"edges":[]}';
    const exact = minimal + ' '.repeat(MAX_DRAFT_BYTES - minimal.length);
    expect(decodeDraft(exact).ok).toBe(true);
    expect(decodeDraft(exact + ' ').ok).toBe(false);
    const raw = valid(); raw.nodes[0].data.label = 'é';
    const text = JSON.stringify(raw);
    const utf8Bytes = new TextEncoder().encode(text).byteLength;
    const boundary = text + ' '.repeat(MAX_DRAFT_BYTES - utf8Bytes);
    expect(decodeDraft(boundary).ok).toBe(true);
    expect(decodeDraft(boundary + ' ').ok).toBe(false);
  });

  it.each([
    '{invalid',
    '{"version":1,"nodes":[],"edges":[],"runText":"private-canary"}',
    '{"version":1,"nodes":[],"edges":[],"__proto__":{"execute":true}}',
    ' '.repeat(MAX_DRAFT_BYTES + 1),
    'é'.repeat(MAX_DRAFT_BYTES / 2 + 1),
  ])('rejects stored payload without overwriting or logging its contents', raw => {
    const storage = stored(raw);
    const result = loadStoredDraft(storage);
    expect(result.rejected).toBe(true);
    expect(result.saved).toBeNull();
    expect(result.graph).toEqual(sampleGraph);
    expect(JSON.stringify(result)).not.toContain('private-canary');
    expect(storage.getItem(WORKFLOW_DRAFT_KEY)).toBe(raw);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
  });

  const mutations: Array<[string, (g: any) => void]> = [
    ['node type', g => { g.nodes[0].type = 'Network'; }],
    ['label too long', g => { g.nodes[0].data.label = 'x'.repeat(257); }],
    ['label hidden control', g => { g.nodes[0].data.label = '\u0000'; }],
    ['untrusted node field', g => { g.nodes[0].data.command = 'run'; }],
    ['duplicate node ID', g => { g.nodes.push(g.nodes[0]); }],
    ['invalid ID', g => { g.nodes[0].id = 'a"]'; g.edges[0].source = 'a"]'; }],
    ['huge coordinate', g => { g.nodes[0].position.x = 1e300; }],
    ['invalid port', g => { g.edges[0].targetHandle = 'x y'; }],
    ['dangling connection', g => { g.edges[0].source = 'absent'; }],
    ['duplicate edge ID', g => { g.edges.push(g.edges[0]); }],
    ['nonboolean animation', g => { g.edges[0].animated = 'true'; }],
    ['edge data', g => { g.edges[0].data = { command: 'run' }; }],
    ['excess nodes', g => { g.nodes = Array.from({ length: MAX_DRAFT_NODES + 1 }, (_, i) => ({ ...g.nodes[0], id: String(i) })); }],
    ['excess edges', g => { g.edges = Array.from({ length: MAX_DRAFT_EDGES + 1 }, (_, i) => ({ ...g.edges[0], id: String(i) })); }],
  ];
  it.each(mutations)('refuses malformed persisted %s', (_name, change) => {
    const graph = valid(); change(graph);
    expect(loadStoredDraft(stored(JSON.stringify(graph))).rejected).toBe(true);
    expect(parseDraft(JSON.stringify(graph))).toBeNull();
  });

  it('accepts exact diagram shape caps and refuses a further node or connection edit', () => {
    const nodes = Array.from({length: MAX_DRAFT_NODES}, (_, i) => ({
      ...sampleGraph.nodes[0], id: 'n' + i,
    }));
    const edges = Array.from({length: MAX_DRAFT_EDGES}, (_, i) => ({
      id: 'e' + i, source: nodes[i % MAX_DRAFT_NODES].id, target: nodes[(i + 1) % MAX_DRAFT_NODES].id,
    }));
    const graph = {nodes, edges};
    expect(parseDraft(serializeDraft(graph))).not.toBeNull();
    const state = createHistory(graph);
    expect(workflowReducer(state, { type:'add', node:{ ...nodes[0], id:'beyond' }})).toBe(state);
    expect(workflowReducer(state, { type:'connect', connection:{source:'n0',target:'n2',sourceHandle:null,targetHandle:null} })).toBe(state);
  });

  it('generates a bounded unique connection ID even for maximum-length imported node IDs', () => {
    const graph = structuredClone(sampleGraph);
    graph.nodes[0].id = 'a'.repeat(128);
    graph.nodes[1].id = 'b'.repeat(128);
    graph.edges = [];
    const next = workflowReducer(createHistory(graph), {
      type:'connect', connection:{source:graph.nodes[0].id,target:graph.nodes[1].id,sourceHandle:null,targetHandle:null},
    });
    expect(next.present.edges).toHaveLength(1);
    expect(next.present.edges[0].id.length).toBeLessThanOrEqual(128);
    expect(parseDraft(serializeDraft(next.present))).not.toBeNull();
  });

  it('only explicitly saves valid canonical diagrams and leaves invalid prior data unchanged on failure', () => {
    const storage = stored('{private old draft}');
    const invalid = structuredClone(sampleGraph);
    invalid.nodes[0].position.x = Infinity;
    expect(saveStoredDraft(storage, invalid, {kind:'unreadable'}).ok).toBe(false);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.getItem(WORKFLOW_DRAFT_KEY)).toBe('{private old draft}');
    const graph = structuredClone(sampleGraph) as WorkflowGraph & { runText:string };
    graph.runText = 'private runtime';
    const saved = saveStoredDraft(storage, graph, {kind:'unreadable'});
    expect(saved.ok).toBe(true);
    expect(storage.getItem(WORKFLOW_DRAFT_KEY)).toBe(serializeDraft(sampleGraph));
    expect(storage.getItem('unrelated-session')).toBe('keep');
  });

  it('clears only the current unreadable draft, preserving other storage and any newer valid replacement', () => {
    const storage = stored('{invalid');
    expect(clearUnreadableDraft(storage)).toEqual({ok:true});
    expect(storage.removeItem).toHaveBeenCalledExactlyOnceWith(WORKFLOW_DRAFT_KEY);
    expect(storage.getItem('unrelated-session')).toBe('keep');
    expect(storage.getItem(WORKFLOW_DRAFT_KEY)).toBeNull();

    const newer = stored(serializeDraft(sampleGraph));
    expect(clearUnreadableDraft(newer).ok).toBe(false);
    expect(saveStoredDraft(newer, sampleGraph, {kind:'unreadable'}).ok).toBe(false);
    expect(newer.removeItem).not.toHaveBeenCalled();
    expect(newer.setItem).not.toHaveBeenCalled();

    const empty = stored(null);
    expect(clearUnreadableDraft(empty)).toEqual({ok:true});
    expect(empty.removeItem).not.toHaveBeenCalled();
  });

  it('treats bounded different-version JSON as incompatible, not a corrupt draft to erase', () => {
    for (const version of [0, 2, Number.MAX_SAFE_INTEGER]) {
      const future = JSON.stringify({version, newDiagram:{private:'future-version-private-canary'}});
      const storage = stored(future);
      const opened = loadStoredDraft(storage);
      expect(decodeDraft(future)).toMatchObject({ok:false,incompatibleVersion:true});
      expect(readWorkflowTransfer(future).ok).toBe(false);
      expect(parseDraft(future)).toBeNull();
      expect(opened).toMatchObject({rejected:false, saved:null, graph:sampleGraph,
        observation:{kind:'incompatible'}, error:expect.stringContaining('different diagram version')});
      expect(JSON.stringify(opened)).not.toContain('future-version-private-canary');
      for (const kind of ['empty','unreadable','unavailable','incompatible'] as const) {
        expect(saveStoredDraft(storage,sampleGraph,{kind})).toMatchObject({ok:false,conflict:true,incompatibleVersion:true});
      }
      expect(saveStoredDraft(storage,sampleGraph,{kind:'valid',canonical:serializeDraft(sampleGraph)}))
        .toMatchObject({ok:false,conflict:true,incompatibleVersion:true});
      expect(clearUnreadableDraft(storage)).toMatchObject({ok:false,conflict:true,incompatibleVersion:true});
      expect(storage.setItem).not.toHaveBeenCalled();
      expect(storage.removeItem).not.toHaveBeenCalled();
      expect(storage.getItem(WORKFLOW_DRAFT_KEY)).toBe(future);
      expect(storage.getItem('unrelated-session')).toBe('keep');
    }
  });

  it('requires an explicit fresh observation before saving after an incompatible draft is replaced or removed', () => {
    const storage = stored('{"version":2,"private":"keep"}');
    const opened = loadStoredDraft(storage);
    expect(opened.observation.kind).toBe('incompatible');
    const replacement = structuredClone(sampleGraph);
    replacement.nodes[1].type = 'CreateSlug';
    const latest = serializeDraft(replacement);
    for (const raw of [latest, null]) {
      if (raw === null) storage.removeItem(WORKFLOW_DRAFT_KEY);
      else storage.setItem(WORKFLOW_DRAFT_KEY, raw);
      storage.setItem.mockClear();
      expect(saveStoredDraft(storage,sampleGraph,opened.observation)).toMatchObject({ok:false,conflict:true});
      expect(storage.setItem).not.toHaveBeenCalled();
      expect(storage.getItem(WORKFLOW_DRAFT_KEY)).toBe(raw);
      const reloaded = loadStoredDraft(storage);
      expect(reloaded.observation.kind).toBe(raw===null?'empty':'valid');
      expect(saveStoredDraft(storage,reloaded.graph,reloaded.observation).ok).toBe(true);
    }
  });

  it('returns honest storage errors without exposing raw data or submitting actions', () => {
    const storage = stored('{invalid');
    storage.getItem.mockImplementation(() => { throw Error('private-storage-key'); });
    expect(loadStoredDraft(storage)).toMatchObject({rejected:false,saved:null,error:expect.stringContaining('unavailable')});
    expect(clearUnreadableDraft(storage)).toEqual({ok:false,message:'Could not clear the saved draft. Your open diagram is unchanged.'});
    storage.setItem.mockImplementation(() => { throw Error('private-storage-key'); });
    expect(saveStoredDraft(storage, sampleGraph, {kind:'unavailable'}).ok).toBe(false);
  });
});

describe('bounded keyboard/button diagram editing', () => {
  const graphWithJoin = (): WorkflowGraph => {
    const graph = structuredClone(sampleGraph);
    graph.nodes.push(
      { id:'normalize', type:'NormalizeWhitespace', data:{label:'Normalize whitespace'}, position:{x:250,y:300} },
      { id:'slug', type:'CreateSlug', data:{label:'Create slug'}, position:{x:550,y:300} },
      { id:'join', type:'JoinText', data:{label:'Join text'}, position:{x:400,y:450} },
    );
    return graph;
  };

  it('places the next ordinary step in a distinct bounded slot, not on another node', () => {
    const graph = graphWithJoin();
    const pos = nextWorkflowNodePosition(graph)!;
    expect(validDraftPosition(pos)).toBe(true);
    expect(graph.nodes.every(node => Math.abs(node.position.x - pos.x) >= 220 ||
      Math.abs(node.position.y - pos.y) >= 110)).toBe(true);
    expect(nextWorkflowNodePosition(graph)).toEqual(pos);
    expect(nextWorkflowNodePosition({nodes:[],edges:[]})).toEqual({x:100,y:50});
    graph.nodes[0].position = {x:MAX_DRAFT_POSITION,y:MAX_DRAFT_POSITION};
    expect(validDraftPosition(nextWorkflowNodePosition(graph))).toBe(true);
    const full = { nodes:Array.from({length:MAX_DRAFT_NODES},(_,i)=>({...graph.nodes[0],id:'n'+i})), edges:[] };
    expect(nextWorkflowNodePosition(full)).toBeNull();
  });

  it('rejects missing or stale selections, self loops, wrong handles, duplicate edges and ordinary occupied inputs', () => {
    const graph = graphWithJoin();
    for (const [source,target,port] of [
      ['missing','normalize',null],['1','deleted',null],['normalize','normalize',null],
      ['2','normalize',null],['normalize','1',null],
      ['1','normalize','first'],['1','join',null],['1','join','third'],
      ['1','2',null],['normalize','2',null],
    ] as Array<[string,string,string|null]>) {
      expect(prepareManualConnection(graph,source,target,port).connection).toBeUndefined();
    }
    const full = { ...graph, edges:Array.from({length:MAX_DRAFT_EDGES},(_,i)=>({id:'e'+i,source:'1',target:'2'})) };
    expect(prepareManualConnection(full,'1','normalize',null).connection).toBeUndefined();
  });

  it('requires separate parents on the explicit Join ports and preserves exact handles through Undo and Save', () => {
    let state = createHistory(graphWithJoin());
    const connect = (source: string, target: string, port: string|null) => {
      const choice = prepareManualConnection(state.present,source,target,port);
      if (!choice.connection) throw Error(choice.message);
      state = workflowReducer(state,{type:'connect',connection:choice.connection});
    };
    connect('1','normalize',null);
    connect('1','slug',null);
    connect('normalize','join','first');
    expect(prepareManualConnection(state.present,'slug','join','first').connection).toBeUndefined();
    expect(prepareManualConnection(state.present,'normalize','join','second').connection).toBeUndefined();
    connect('slug','join','second');
    const reopened = parseDraft(serializeDraft(state.present))!;
    expect(reopened.edges.filter(e=>e.target==='join').map(e=>[e.source,e.targetHandle]))
      .toEqual([['normalize','first'],['slug','second']]);
    expect(validateTextWorkflow(reopened)).toBeNull();
    state = workflowReducer(state,{type:'undo'});
    expect(state.present.edges.filter(e=>e.target==='join')).toHaveLength(1);
    state = workflowReducer(state,{type:'redo'});
    expect(state.present.edges.filter(e=>e.target==='join')).toHaveLength(2);
  });

  it('retains inert imported wiring and permits a valid diagram-only Parallel fork without running it', () => {
    const graph = graphWithJoin();
    graph.nodes.push(
      { id: 'parallel', type: 'Parallel', data: { label: 'Parallel' }, position: { x: 650, y: 50 } },
      { id: 'cycleA', type: 'NormalizeWhitespace', data: { label: 'Old A' }, position: { x: 800, y: 300 } },
      { id: 'cycleB', type: 'CreateSlug', data: { label: 'Old B' }, position: { x: 800, y: 450 } },
    );
    graph.edges.push({ id: 'old-ab', source: 'cycleA', target: 'cycleB' }, { id: 'old-ba', source: 'cycleB', target: 'cycleA' });
    const imported = parseDraft(serializeDraft(graph))!;
    let state = createHistory(imported);
    for (const [source, target] of [['1', 'parallel'], ['parallel', 'normalize'], ['parallel', 'slug']]) {
      const choice = prepareManualConnection(state.present, source, target, null);
      if (!choice.connection) throw Error(choice.message);
      state = workflowReducer(state, { type: 'connect', connection: choice.connection });
    }
    const edited = parseDraft(serializeDraft(state.present))!;
    expect(edited.edges.slice(0, imported.edges.length)).toEqual(imported.edges);
    expect(edited.edges.slice(imported.edges.length).map(edge => [edge.source, edge.target])).toEqual([
      ['1', 'parallel'], ['parallel', 'normalize'], ['parallel', 'slug'],
    ]);
    expect(validateTextWorkflow(edited)).not.toBeNull();
    const removal = prepareManualRemoval(state.present, { kind: 'edge', id: 'old-ba' });
    if (!removal.action) throw Error(removal.message);
    state = workflowReducer(state, removal.action);
    expect(state.present.edges.some(edge => edge.id === 'old-ba')).toBe(false);
    state = workflowReducer(state, { type: 'undo' });
    expect(state.present.edges.some(edge => edge.id === 'old-ba')).toBe(true);
    expect(validateTextWorkflow(state.present)).not.toBeNull();
  });

  it('rejects cycles even in a disconnected graph before adding a manual connection', () => {
    const graph = graphWithJoin();
    graph.edges.push({id:'chain',source:'normalize',target:'slug'});
    expect(prepareManualConnection(graph,'slug','normalize',null).message).toMatch(/cycle/);
    expect(graph.edges).toHaveLength(2);
  });
});


describe('fixed repeat count diagram persistence',()=>{
  const loop=():WorkflowGraph=>{
    const graph=structuredClone(sampleGraph);
    graph.nodes[1].type='Loop';graph.nodes[1].data=newWorkflowNodeData('Loop');
    return graph;
  };
  it('retains legacy unconfigured Loop, exact integer count, and undo/redo as inert diagram data',()=>{
    const initial=createHistory(loop());
    expect(parseDraft(serializeDraft(initial.present))?.nodes[1].data.repeatCount).toBeUndefined();
    expect(validateTextWorkflow(initial.present)).toMatch(/Configure each Repeat text/);
    const configured=workflowReducer(initial,{type:'repeat-count',nodeId:'2',count:4});
    expect(validateTextWorkflow(configured.present)).toBeNull();
    expect(configured.present.nodes[1].data.repeatCount).toBe(4);
    expect(configured.past).toHaveLength(1);
    const undone=workflowReducer(configured,{type:'undo'});
    expect(validateTextWorkflow(undone.present)).toMatch(/Configure each Repeat text/);
    const redone=workflowReducer(undone,{type:'redo'});
    expect(redone.present.nodes[1].data.repeatCount).toBe(4);
    const cleared=workflowReducer(redone,{type:'repeat-count',nodeId:'2',count:undefined});
    expect(Object.hasOwn(cleared.present.nodes[1].data,'repeatCount')).toBe(false);
    expect(workflowReducer(redone,{type:'repeat-count',nodeId:'1',count:2})).toBe(redone);
    expect(workflowReducer(redone,{type:'repeat-count',nodeId:'2',count:5})).toBe(redone);
  });

  it('round-trips the exact configured copy count and rejects other node/hidden/invalid loop parameters',()=>{
    const graph=loop();graph.nodes[1].data.repeatCount=3;
    const exported=writeWorkflowTransfer(graph);
    if(!('json' in exported))throw Error(exported.message);
    const decoded=readWorkflowTransfer(exported.json);
    if(!('graph' in decoded))throw Error(decoded.message);
    expect(decoded.graph.nodes[1].data.repeatCount).toBe(3);
    expect(validateTextWorkflow(decoded.graph)).toBeNull();
    const storage=stored(null);
    expect(saveStoredDraft(storage,decoded.graph,{kind:'empty'}).ok).toBe(true);
    expect(loadStoredDraft(storage).graph.nodes[1].data.repeatCount).toBe(3);
    const raw=JSON.parse(serializeDraft(graph));
    for(const count of [null,'3',true,0,1,5,2.5]){
      raw.nodes[1].data.repeatCount=count;
      expect(readWorkflowTransfer(JSON.stringify(raw)).ok).toBe(false);
    }
    raw.nodes[1].data.repeatCount=3;raw.nodes[1].data.body='arbitrary';
    expect(readWorkflowTransfer(JSON.stringify(raw)).ok).toBe(false);
    delete raw.nodes[1].data.body;raw.nodes[0].data.repeatCount=2;
    expect(readWorkflowTransfer(JSON.stringify(raw)).ok).toBe(false);
  });
});

describe('explicit keyboard/button removal', () => {
  function graph(): WorkflowGraph {
    const g=structuredClone(sampleGraph);
    g.nodes[1].type='Condition';
    g.nodes[1].data={label:'Condition',conditionLiteral:'urgent'};
    g.nodes.push(
      {id:'matched',type:'NormalizeWhitespace',position:{x:50,y:240},data:{label:'Normalize'}},
      {id:'other',type:'CreateSlug',position:{x:400,y:240},data:{label:'Slug'}},
      {id:'independent',type:'ToolCall',position:{x:500,y:50},data:{label:'Words'}},
    );
    g.edges.push(
      {id:'matched',source:'2',sourceHandle:'match',target:'matched'}, // Valid edge and node ID can coincide.
      {id:'otherwise',source:'2',sourceHandle:'otherwise',target:'other'},
      {id:'independent-edge',source:'1',target:'independent'},
    );
    return g;
  }

  it('removes only the selected named connection, keeps same-ID node, and Undo restores exact valid condition', () => {
    const before=createHistory(graph());
    expect(validateTextWorkflow(before.present)).toBeNull();
    const choice=prepareManualRemoval(before.present,{kind:'edge',id:'matched'});
    if(!choice.action)throw Error(choice.message);
    expect(choice.incidentEdges).toBe(1);
    expect(choice.action).toEqual({type:'delete',nodeIds:[],edgeIds:['matched']});
    const removed=workflowReducer(before,choice.action);
    expect(removed.present.nodes).toHaveLength(5);
    expect(removed.present.nodes.some(n=>n.id==='matched')).toBe(true);
    expect(removed.present.edges.map(edge=>edge.id)).toEqual(['e1-2','otherwise','independent-edge']);
    expect(removed.past).toHaveLength(1);
    expect(validateTextWorkflow(removed.present)).not.toBeNull();
    const undone=workflowReducer(removed,{type:'undo'});
    expect(serializeDraft(undone.present)).toBe(serializeDraft(before.present));
    expect(validateTextWorkflow(undone.present)).toBeNull();
    expect(undone.present.nodes[1].data.conditionLiteral).toBe('urgent');
    expect(undone.present.edges.find(e=>e.id==='matched')?.sourceHandle).toBe('match');
    const redone=workflowReducer(undone,{type:'redo'});
    expect(serializeDraft(redone.present)).toBe(serializeDraft(removed.present));
    expect(prepareManualRemoval(redone.present,{kind:'edge',id:'matched'}).action).toBeUndefined();
  });

  it('removes a chosen step and all incident arrows in one history edit, never auto-saves, and persists only on explicit Save', () => {
    const before=createHistory(graph());
    const raw=serializeDraft(before.present);
    const storage=stored(raw);
    const observed=loadStoredDraft(storage).observation;
    const choice=prepareManualRemoval(before.present,{kind:'node',id:'2'});
    if(!choice.action)throw Error(choice.message);
    expect(choice.incidentEdges).toBe(3);
    const removed=workflowReducer(before,choice.action);
    expect(removed.past).toHaveLength(1);
    expect(removed.present.nodes.map(n=>n.id)).toEqual(['1','matched','other','independent']);
    expect(removed.present.edges.map(edge=>edge.id)).toEqual(['independent-edge']);
    expect(storage.getItem(WORKFLOW_DRAFT_KEY)).toBe(raw);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(serializeDraft(workflowReducer(removed,{type:'undo'}).present)).toBe(raw);
    expect(saveStoredDraft(storage,removed.present,observed).ok).toBe(true);
    expect(serializeDraft(loadStoredDraft(storage).graph)).toBe(serializeDraft(removed.present));
  });

  it('rejects stale, malformed and ambiguous selections rather than removing another item', () => {
    const current=graph();
    for(const item of [
      {kind:'node',id:'otherwise'}, {kind:'edge',id:'other'}, {kind:'node',id:'missing'},
      {kind:'node',id:'x"]'}, {kind:'edge',id:'a'.repeat(129)},
    ] as const) expect(prepareManualRemoval(current,item).action).toBeUndefined();
    const duplicateNode={...current,nodes:[...current.nodes,current.nodes[0]]};
    expect(prepareManualRemoval(duplicateNode,{kind:'node',id:'1'}).action).toBeUndefined();
    const duplicateEdge={...current,edges:[...current.edges,current.edges[0]]};
    expect(prepareManualRemoval(duplicateEdge,{kind:'edge',id:'e1-2'}).action).toBeUndefined();
    expect(current.nodes).toHaveLength(5);
    expect(current.edges).toHaveLength(4);
  });
});

describe('configured literal filter diagram schema', () => {
  const filtered = (): WorkflowGraph => {
    const graph=structuredClone(sampleGraph);
    graph.nodes[1].type='FilterLines';
    graph.nodes[1].data=newWorkflowNodeData('FilterLines');
    return graph;
  };
  it('saves an incomplete editable filter but blocks Run until literal is configured; Undo restores configuration only', () => {
    const graph=filtered();
    expect(parseDraft(serializeDraft(graph))?.nodes[1].data.filterLiteral).toBe('');
    expect(validateTextWorkflow(graph)).toMatch(/Configure each Keep matching lines/);
    const initial=createHistory(graph);
    const edited=workflowReducer(initial,{type:'filter-literal',nodeId:'2',literal:'[x].*'});
    expect(edited.present.nodes[1].data.filterLiteral).toBe('[x].*');
    expect(validateTextWorkflow(edited.present)).toBeNull();
    expect(edited.past).toHaveLength(1);
    expect(workflowReducer(edited,{type:'undo'}).present.nodes[1].data.filterLiteral).toBe('');
    expect(workflowReducer(edited,{type:'filter-literal',nodeId:'1',literal:'x'})).toBe(edited);
    expect(workflowReducer(edited,{type:'filter-literal',nodeId:'2',literal:'x'.repeat(129)})).toBe(edited);
  });

  it('round-trips the exact configured literal in storage and transfer but excludes raw run fields', () => {
    const graph=filtered() as WorkflowGraph & {runText:string; result:string};
    graph.nodes[1].data.filterLiteral='  لفظ [x].* ';
    graph.runText='private runtime';graph.result='private output';
    Object.assign(graph.nodes[1].data,{command:'never execute',apiKey:'private-canary'});
    const result=writeWorkflowTransfer(graph);
    if(!('json' in result))throw Error(result.message);
    expect(result.json).toContain('لفظ [x].*');
    expect(result.json).not.toMatch(/private runtime|private output|private-canary|command/);
    const decoded=readWorkflowTransfer(result.json);
    if(!('graph' in decoded))throw Error(decoded.message);
    expect(decoded.graph.nodes[1].data).toEqual({label:'New FilterLines',filterLiteral:'  لفظ [x].* '});
    expect(validateTextWorkflow(decoded.graph)).toBeNull();
  });

  it('rejects filter configuration on other kinds, extra config fields and invalid raw literal values', () => {
    const wrong=valid();
    wrong.nodes[1].data.filterLiteral='a';
    expect(readWorkflowTransfer(JSON.stringify(wrong)).ok).toBe(false);
    const graph=JSON.parse(serializeDraft(filtered()));
    for(const literal of [null,9,'x'.repeat(129),'a\r\nb','a\u0000','a\u202eb','a\u2028b']){
      graph.nodes[1].data.filterLiteral=literal;
      expect(readWorkflowTransfer(JSON.stringify(graph)).ok).toBe(false);
    }
    graph.nodes[1].data.filterLiteral='a';
    graph.nodes[1].data.regex='.*';
    expect(readWorkflowTransfer(JSON.stringify(graph)).ok).toBe(false);
  });
});

describe('optimistic protection for an open saved diagram', () => {
  it('refuses to overwrite a newer valid diagram after loading a valid draft', () => {
    const storage = stored(serializeDraft(sampleGraph));
    const opened = loadStoredDraft(storage);
    const localEdit = structuredClone(opened.graph);
    localEdit.nodes[1].type = 'CreateSlug';
    const newer = structuredClone(sampleGraph);
    newer.nodes[1].type = 'NormalizeWhitespace';
    const latest = serializeDraft(newer);
    storage.setItem(WORKFLOW_DRAFT_KEY, latest);
    storage.setItem.mockClear();
    expect(saveStoredDraft(storage, localEdit, opened.observation)).toMatchObject({ok:false,conflict:true});
    expect(storage.getItem(WORKFLOW_DRAFT_KEY)).toBe(latest);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(localEdit.nodes[1].type).toBe('CreateSlug');
    expect(storage.getItem('unrelated-session')).toBe('keep');
  });

  it('compares canonical diagrams, not pretty JSON or omitted legacy fields', () => {
    const storage = stored(serializeDraft(sampleGraph));
    const opened = loadStoredDraft(storage);
    const raw = valid();
    raw.edges[0].animated = true;
    delete raw.edges[0].sourceHandle; delete raw.edges[0].targetHandle;
    storage.setItem(WORKFLOW_DRAFT_KEY, JSON.stringify(raw,null,2));
    const equivalent = loadStoredDraft(storage);
    expect(sameDraftObservation(opened.observation,equivalent.observation)).toBe(true);
    const edit = structuredClone(opened.graph);
    edit.nodes[1].type = 'CreateSlug';
    expect(saveStoredDraft(storage,edit,opened.observation).ok).toBe(true);
    expect(loadStoredDraft(storage).graph.nodes[1].type).toBe('CreateSlug');
  });

  it('never silently recreates a cleared draft or overwrites unreadable data encountered after a valid restore', () => {
    const storage = stored(serializeDraft(sampleGraph));
    const opened = loadStoredDraft(storage);
    for (const newer of [null,'{unreadable replacement}']) {
      if (newer===null) storage.removeItem(WORKFLOW_DRAFT_KEY);
      else storage.setItem(WORKFLOW_DRAFT_KEY,newer);
      storage.setItem.mockClear();
      expect(saveStoredDraft(storage,sampleGraph,opened.observation)).toMatchObject({ok:false,conflict:true});
      expect(storage.getItem(WORKFLOW_DRAFT_KEY)).toBe(newer);
      expect(storage.setItem).not.toHaveBeenCalled();
    }
  });

  it('empty or unavailable observations cannot overwrite a newly appeared stored value', () => {
    for (const current of [serializeDraft(sampleGraph),'{invalid new data}']) {
      const storage = stored(current);
      for (const kind of ['empty','unavailable'] as const) {
        expect(saveStoredDraft(storage,sampleGraph,{kind})).toMatchObject({ok:false,conflict:true});
      }
      expect(storage.setItem).not.toHaveBeenCalled();
      expect(storage.getItem(WORKFLOW_DRAFT_KEY)).toBe(current);
    }
    const empty = stored(null);
    expect(saveStoredDraft(empty,sampleGraph,{kind:'unavailable'}).ok).toBe(true);
    expect(loadStoredDraft(empty).observation.kind).toBe('valid');
  });

  it('reload/reset discards history only for the explicitly selected bounded replacement', () => {
    const initial = createHistory(sampleGraph);
    const modified = workflowReducer(initial,{type:'add',node:{
      id:'unsaved',type:'CreateSlug',position:{x:100,y:300},data:{label:'Slug'},
    }});
    expect(modified.past).toHaveLength(1);
    const latest = structuredClone(sampleGraph);
    latest.nodes[1].type = 'NormalizeWhitespace';
    const reset = workflowReducer(modified,{type:'reset',graph:latest});
    expect(reset.present.nodes.map(n=>n.type)).toEqual(['UserMessage','NormalizeWhitespace']);
    expect(reset.past).toEqual([]);
    expect(reset.future).toEqual([]);
    latest.nodes[1].type = 'Loop';
    expect(reset.present.nodes[1].type).toBe('NormalizeWhitespace');
    expect(workflowReducer(reset,{type:'undo'})).toBe(reset);
  });
});


describe('typed conditional workflow configuration and manual output ports', () => {
  const conditionGraph = (): WorkflowGraph => {
    const graph=structuredClone(sampleGraph);
    graph.nodes[1].type='Condition';
    graph.nodes[1].data=newWorkflowNodeData('Condition');
    graph.nodes.push(
      {id:'matched',type:'NormalizeWhitespace',position:{x:100,y:300},data:{label:'Normalize whitespace'}},
      {id:'other',type:'CreateSlug',position:{x:400,y:300},data:{label:'Create slug'}},
    );
    return graph;
  };
  it('keeps old Condition drafts editable but blocked, and stores only valid matching configuration',()=>{
    const graph=conditionGraph();
    expect(decodeDraft(serializeDraft(graph)).ok).toBe(true);
    expect(validateTextWorkflow(graph)).toMatch(/Configure If text contains/);
    const old=JSON.parse(serializeDraft(graph));delete old.nodes[1].data.conditionLiteral;
    expect(parseDraft(JSON.stringify(old))?.nodes[1].data.conditionLiteral).toBe('');
    const initial=createHistory(graph);
    const configured=workflowReducer(initial,{type:'condition-literal',nodeId:'2',literal:'  لفظ .*'});
    expect(configured.present.nodes[1].data.conditionLiteral).toBe('  لفظ .*');
    expect(workflowReducer(configured,{type:'undo'}).present.nodes[1].data.conditionLiteral).toBe('');
    for(const bad of ['a\nb','x'.repeat(129)]){
      expect(workflowReducer(configured,{type:'condition-literal',nodeId:'2',literal:bad})).toBe(configured);
    }
    expect(workflowReducer(configured,{type:'condition-literal',nodeId:'1',literal:'a'})).toBe(configured);
    const raw=JSON.parse(serializeDraft(configured.present));
    raw.nodes[1].data.conditionLiteral=null;
    expect(readWorkflowTransfer(JSON.stringify(raw)).ok).toBe(false);
    raw.nodes[1].data.conditionLiteral='a';raw.nodes[1].data.filterLiteral='b';
    expect(readWorkflowTransfer(JSON.stringify(raw)).ok).toBe(false);
    delete raw.nodes[1].data.filterLiteral;raw.nodes[0].data.conditionLiteral='wrong';
    expect(readWorkflowTransfer(JSON.stringify(raw)).ok).toBe(false);
  });

  it('requires exactly one explicit connection per distinct condition output and round-trips them',()=>{
    let state=createHistory(conditionGraph());
    state=workflowReducer(state,{type:'condition-literal',nodeId:'2',literal:'urgent'});
    const graph=state.present;
    expect(prepareManualConnection(graph,'2','matched',null).connection).toBeUndefined();
    expect(prepareManualConnection(graph,'2','matched',null,'first').connection).toBeUndefined();
    expect(prepareManualConnection(graph,'1','matched',null,'match').connection).toBeUndefined();
    const m=prepareManualConnection(graph,'2','matched',null,'match');
    if(!m.connection)throw Error(m.message);
    state=workflowReducer(state,{type:'connect',connection:m.connection});
    expect(prepareManualConnection(state.present,'2','other',null,'match').connection).toBeUndefined();
    expect(prepareManualConnection(state.present,'2','matched',null,'otherwise').connection).toBeUndefined();
    const other=prepareManualConnection(state.present,'2','other',null,'otherwise');
    if(!other.connection)throw Error(other.message);
    state=workflowReducer(state,{type:'connect',connection:other.connection});
    expect(validateTextWorkflow(state.present)).toBeNull();
    const exported=writeWorkflowTransfer(state.present);
    if(!('json' in exported))throw Error(exported.message);
    const roundtrip=readWorkflowTransfer(exported.json);
    if(!('graph' in roundtrip))throw Error(roundtrip.message);
    expect(roundtrip.graph.edges.filter(e=>e.source==='2').map(e=>[e.sourceHandle,e.target]))
      .toEqual([['match','matched'],['otherwise','other']]);
    expect(validateTextWorkflow(roundtrip.graph)).toBeNull();
  });
});
