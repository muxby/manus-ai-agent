import { afterEach, describe, expect, it, vi } from 'vitest';
import { permissionManager, type PermissionRequest, type PermissionResponse } from '../../src/agent-core/security/permissions';
import { auditService } from '../../src/agent-core/security/audit';
import { globalRegistry } from '../../src/tools/registry';
import { readWorkflowTransfer, writeWorkflowTransfer } from '../../src/components/workflows/workflowTransfer';
import { getWorkflowTextTool } from '../../src/tools/workflowTextTools';
import { MAX_WORKFLOW_LITERAL } from '../../src/lib/workflowLiteral';
import { MAX_WORKFLOW_STEPS, MAX_WORKFLOW_INPUT, canStopTextWorkflow, stopTextWorkflow, startTextWorkflow, validateTextWorkflow } from '../../src/components/workflows/textWorkflow';
import { type WorkflowGraph, type WorkflowNodeKind, parseDraft, sampleGraph, serializeDraft, loadStoredDraft, saveStoredDraft, clearUnreadableDraft, WORKFLOW_DRAFT_KEY } from '../../src/components/workflows/workflowDraft';

function chain(...types: WorkflowNodeKind[]): WorkflowGraph {
  const nodes = (['UserMessage', ...types] as WorkflowNodeKind[]).map((type, index) => ({
    id: String(index), type, position: { x: 100, y: 80 * index }, data: { label: type },
  }));
  return { nodes, edges: nodes.slice(1).map((node, index) => ({
    id: `chain-${index}`, source: nodes[index].id, target: node.id,
  })) };
}


function forkedTextGraph(): WorkflowGraph {
  const graph = chain('NormalizeWhitespace', 'CreateSlug', 'ToolCall', 'ToolCall', 'NormalizeWhitespace');
  graph.edges = [['0','1'], ['1','2'], ['1','3'], ['2','4'], ['0','5']]
    .map(([source, target]) => ({ id: source + target, source, target }));
  return graph;
}

function repeatGraph(count?: number, ...downstream: WorkflowNodeKind[]): WorkflowGraph {
  const graph=chain('Loop',...downstream);
  if(count!==undefined)graph.nodes[1].data.repeatCount=count;
  return graph;
}

function conditionalGraph(literal = 'urgent'): WorkflowGraph {
  const graph = chain('Condition','NormalizeWhitespace','CreateSlug');
  graph.nodes[1].data.conditionLiteral = literal;
  graph.edges = [
    {id:'condition',source:'0',target:'1'},
    {id:'match',source:'1',sourceHandle:'match',target:'2'},
    {id:'otherwise',source:'1',sourceHandle:'otherwise',target:'3'},
  ];
  return graph;
}

function conditionalForkGraph(): WorkflowGraph {
  const graph = conditionalGraph();
  graph.nodes.push(
    {id:'4',type:'ToolCall',position:{x:0,y:0},data:{label:'Word count'}},
    {id:'5',type:'DeduplicateLines',position:{x:0,y:0},data:{label:'Remove duplicate lines'}},
  );
  graph.edges.push({id:'count',source:'2',target:'4'},{id:'independent',source:'0',target:'5'});
  return graph;
}

function joinedTextGraph(): WorkflowGraph {
  // Join id 1 sorts ahead of ids 2 and 3: it must still wait for both parents.
  const graph = chain('JoinText', 'CreateSlug', 'NormalizeWhitespace');
  graph.edges = [
    { id: 'slug', source: '0', target: '2' },
    { id: 'normalize', source: '0', target: '3' },
    { id: 'first', source: '3', target: '1', targetHandle: 'first' },
    { id: 'second', source: '2', target: '1', targetHandle: 'second' },
  ];
  return graph;
}

describe('manual local workflow preflight', () => {
  it('accepts the exact text-to-word-count graph', () => {
    expect(validateTextWorkflow(sampleGraph)).toBeNull();
  });

  it('accepts line-cleanup steps in a v1 diagram, including after export/import normalization', () => {
    const graph = chain('TrimNonblankLines', 'DeduplicateLines', 'ToolCall');
    expect(validateTextWorkflow(graph)).toBeNull();
    const portable = writeWorkflowTransfer(graph);
    if (!('json' in portable)) throw Error(portable.message);
    const loaded = readWorkflowTransfer(portable.json);
    if (!('graph' in loaded)) throw Error(loaded.message);
    const reopened = loaded.graph;
    expect(reopened.nodes.map(node => node.type)).toEqual(['UserMessage','TrimNonblankLines','DeduplicateLines','ToolCall']);
    expect(validateTextWorkflow(reopened)).toBeNull();
  });

  it('rejects reversed, unconnected or cyclic graphs', () => {
    const back = { id: 'back', source: '2', target: '1' };
    for (const edges of [[], [back], [...sampleGraph.edges, back]]) {
      expect(validateTextWorkflow({ ...sampleGraph, edges })).toMatch(/one arrow/);
    }
  });

  it('rejects unsupported nodes, even when an otherwise valid chain is connected', () => {
    const extra = { ...sampleGraph.nodes[0], id: 'unrelated', type: 'SubWorkflow' } as const;
    expect(validateTextWorkflow({ ...sampleGraph, nodes: [...sampleGraph.nodes, extra] })).toMatch(/unsupported/);
  });

  it('allows the step cap and preserves new kinds in old version-1 diagram data', () => {
    const maxChain = chain(...Array(MAX_WORKFLOW_STEPS - 1).fill('NormalizeWhitespace'), 'ToolCall');
    expect(validateTextWorkflow(maxChain)).toBeNull();
    expect(parseDraft(serializeDraft(chain('NormalizeWhitespace', 'CreateSlug')))?.nodes.map(node => node.type))
      .toEqual(['UserMessage', 'NormalizeWhitespace', 'CreateSlug']);
    expect(validateTextWorkflow(chain(...Array(MAX_WORKFLOW_STEPS + 1).fill('NormalizeWhitespace'))))
      .toMatch(/at most 6/);
  });

  it('allows forks but rejects implicit joins, unreachable cycles, missing endpoints, duplicates and non-leaf counts', () => {
    const valid = chain('NormalizeWhitespace', 'CreateSlug', 'NormalizeWhitespace');
    const edge = (source: string, target: string) => ({ id: source + target, source, target });
    for (const edges of [
      [edge('0','1'), edge('0','2'), edge('1','2')], // two parents and unreachable node
      [edge('0', '1'), edge('2', '3'), edge('3', '2')], // disconnected cycle
      [edge('0', '1'), edge('1', '2'), edge('2', 'not-a-step')], // dangling
    ]) expect(validateTextWorkflow({ ...valid, edges })).toMatch(/one parent/);

    expect(validateTextWorkflow(forkedTextGraph())).toBeNull();
    const bogusHandle = valid.edges.map(edge => ({ ...edge, targetHandle: 'nonexistent' }));
    expect(validateTextWorkflow({ ...valid, edges: bogusHandle })).toMatch(/one parent/);
    const duplicateEdges = valid.edges.map(edge => ({ ...edge, id: 'duplicate' }));
    expect(validateTextWorkflow({ ...valid, edges: duplicateEdges })).toMatch(/one parent/);
    const duplicate = [valid.nodes[0], valid.nodes[1], valid.nodes[1], valid.nodes[3]];
    expect(validateTextWorkflow({ ...valid, nodes: duplicate })).toMatch(/one parent/);
    expect(validateTextWorkflow(chain('NormalizeWhitespace', 'ToolCall', 'CreateSlug'))).toMatch(/last step/);
  });

  it('validates explicit Join text ports and rejects all other fan-in shapes', () => {
    const graph = joinedTextGraph();
    expect(validateTextWorkflow(graph)).toBeNull();
    const reopened = parseDraft(serializeDraft(graph))!;
    expect(reopened.nodes.some(node => node.type === 'JoinText')).toBe(true);
    expect(reopened.edges.filter(edge => edge.target === '1').map(edge => edge.targetHandle)).toEqual(['first','second']);
    expect(validateTextWorkflow(reopened)).toBeNull();

    for (const edges of [
      graph.edges.slice(0, -1),
      graph.edges.map(edge => edge.id === 'second' ? { ...edge, targetHandle: 'first' } : edge),
      graph.edges.map(edge => edge.id === 'second' ? { ...edge, targetHandle: null } : edge),
      graph.edges.map(edge => edge.id === 'second' ? { ...edge, targetHandle: 'third' } : edge),
      graph.edges.map(edge => edge.id === 'second' ? { ...edge, source: '3' } : edge),
      graph.edges.map(edge => edge.id === 'slug' ? { ...edge, source: '1' } : edge), // cycle via second input
      graph.edges.map(edge => edge.id === 'slug' ? { ...edge, targetHandle: 'first' } : edge),
    ]) expect(validateTextWorkflow({ ...graph, edges })).not.toBeNull();

    const countParent = graph.nodes.map(node => node.id === '2' ? { ...node, type: 'ToolCall' as const } : node);
    expect(validateTextWorkflow({ ...graph, nodes: countParent })).toMatch(/last step/);
  });

  it('validates exactly one configured condition and both exclusive output handles, while preserving old v1 diagram data', () => {
    const graph = conditionalGraph();
    expect(validateTextWorkflow(graph)).toBeNull();
    const exported = writeWorkflowTransfer(graph);
    if (!('json' in exported)) throw Error(exported.message);
    const reopened = readWorkflowTransfer(exported.json);
    if (!('graph' in reopened)) throw Error(reopened.message);
    expect(reopened.graph.nodes[1].data.conditionLiteral).toBe('urgent');
    expect(reopened.graph.edges.filter(e=>e.source==='1').map(e=>e.sourceHandle)).toEqual(['match','otherwise']);
    expect(validateTextWorkflow(reopened.graph)).toBeNull();

    for(const literal of [undefined,'','x'.repeat(MAX_WORKFLOW_LITERAL+1),'a\nb','a\u202eb']){
      const incomplete=conditionalGraph();
      incomplete.nodes[1].data.conditionLiteral=literal;
      expect(validateTextWorkflow(incomplete)).toMatch(/Configure If text contains/);
    }
    const wrongKind=chain('NormalizeWhitespace');
    wrongKind.nodes[1].data.conditionLiteral='urgent';
    expect(validateTextWorkflow(wrongKind)).toMatch(/condition literal belongs only/);
    for(const edges of [
      graph.edges.slice(0,-1),
      graph.edges.map(e=>e.id==='match'?{...e,sourceHandle:null}:e),
      graph.edges.map(e=>e.id==='otherwise'?{...e,sourceHandle:'match'}:e),
      graph.edges.map(e=>e.id==='otherwise'?{...e,target:'2'}:e),
      graph.edges.map(e=>e.id==='condition'?{...e,sourceHandle:'match'}:e),
      graph.edges.map(e=>e.id==='otherwise'?{...e,sourceHandle:'third'}:e),
      graph.edges.map(e=>e.id==='otherwise'?{...e,source:'3',target:'3'}:e),
    ]) expect(validateTextWorkflow({...graph,edges})).not.toBeNull();

    const second=conditionalGraph();
    second.nodes[2].type='Condition';
    second.nodes[2].data.conditionLiteral='other';
    expect(validateTextWorkflow(second)).toMatch(/at most one/);
    const join=conditionalGraph();
    join.nodes[2].type='JoinText';
    expect(validateTextWorkflow(join)).toMatch(/cannot include Join text/);
  });

  it('keeps old Loop editable but blocks missing/invalid counts, arbitrary cycles and expanded operation over-budget',()=>{
    for(const count of [undefined,0,1,5,2.5,Infinity]){
      expect(validateTextWorkflow(repeatGraph(count))).toMatch(/Configure each Repeat text/);
    }
    const wrong=chain('NormalizeWhitespace');wrong.nodes[1].data.repeatCount=3;
    expect(validateTextWorkflow(wrong)).toMatch(/copy count belongs only/);
    const valid=repeatGraph(4,'NormalizeWhitespace','CreateSlug','ToolCall');
    expect(validateTextWorkflow(valid)).toBeNull(); // 3 appends + 3 operations.
    expect(validateTextWorkflow(repeatGraph(4,'NormalizeWhitespace','CreateSlug','TrimNonblankLines','ToolCall')))
      .toMatch(/at most 6 planned local operations/);
    const cycle=repeatGraph(3,'NormalizeWhitespace');
    cycle.edges[0].source='2';
    expect(validateTextWorkflow(cycle)).not.toBeNull();
    const conditional=conditionalGraph();
    conditional.nodes[2].type='Loop';conditional.nodes[2].data.repeatCount=4;
    conditional.nodes[3].type='Loop';conditional.nodes[3].data.repeatCount=4;
    expect(validateTextWorkflow(conditional)).toMatch(/at most 6 planned local operations/); // 1 predicate + both 3-append alternatives.
    const old=readWorkflowTransfer(serializeDraft(repeatGraph()));
    if(!('graph' in old))throw Error(old.message);
    expect(validateTextWorkflow(old.graph)).toMatch(/Configure each Repeat text/);
    for(const diagramOnly of ['Parallel','SubWorkflow'] as const){
      expect(validateTextWorkflow(chain(diagramOnly))).toMatch(/Remove unsupported steps/);
    }
  });

  it('rejects empty and oversized text before executing anything', async () => {
    for (const text of ['', '  ', 'a'.repeat(MAX_WORKFLOW_INPUT + 1)]) {
      const outcome = await startTextWorkflow(sampleGraph, text).outcome;
      expect(outcome.status).toBe('failed');
    }
  });
});

describe('manual workflow and attachment permission boundaries', () => {
  const scope = 'interactive-text-workflow';
  const approvals = new Set<(request: PermissionRequest, respond: (response: PermissionResponse) => void) => void>();

  function onRequest(listener: (request: PermissionRequest, respond: (response: PermissionResponse) => void) => void) {
    approvals.add(listener);
    permissionManager.on('request', listener);
  }

  afterEach(() => {
    for (const listener of approvals) permissionManager.off('request', listener);
    approvals.clear();
    permissionManager.revokePermission('test-workflow-remembered-permission');
    permissionManager.revokePermission('test-workflow-remembered-system');
  });

  it('rejects every Unicode Bidi_Control before workflow approvals while preserving ordinary Unicode literals exactly', async () => {
    const normal = '  اردو 👩‍💻 سطر ';
    const text = 'prefix' + normal + 'suffix\nplain';
    const ctx={sessionId:'workflow-bidi-literal',workingDirectory:'',signal:new AbortController().signal,onProgress:()=>{}};
    const prompt=vi.fn((req:PermissionRequest,respond:(res:PermissionResponse)=>void)=>{
      expect(req.onceOnly).toBe(true);
      expect(req.actionDescription).toContain('Matching literal: '+JSON.stringify(normal)+'.');
      expect(req.actionDescription).not.toContain(text);
      respond({granted:true,scope:'once'});
    });
    onRequest(prompt);
    // Unicode Bidi_Control property: directional marks, embeddings,
    // overrides, pop formatting direction, and isolates (12 scalar values).
    for(const control of ['\u061c','\u200e','\u200f','\u202a','\u202b','\u202c','\u202d','\u202e',
      '\u2066','\u2067','\u2068','\u2069']){
      const literal='left'+control+'right';
      const condition=conditionalGraph(literal), filter=chain('FilterLines');
      filter.nodes[1].data.filterLiteral=literal;
      for(const graph of [condition,filter]){
        expect(validateTextWorkflow(graph)).not.toBeNull();
        expect(readWorkflowTransfer(serializeDraft(graph)).ok).toBe(false);
        await expect(startTextWorkflow(graph,text).outcome).resolves.toMatchObject({status:'failed'});
      }
      for(const name of ['Workflow.containsLiteral','Workflow.filterLines']){
        await expect(globalRegistry.execute(name,{text,literal},ctx,scope)).resolves.toMatchObject({success:false,error:'Invalid workflow text.'});
      }
    }
    expect(prompt).not.toHaveBeenCalled();

    // Neither non-Latin letters, emoji joined by U+200D nor ordinary spaces
    // are direction controls; their exact data and approval must still work.
    const condition=conditionalGraph(normal),filter=chain('FilterLines');
    filter.nodes[1].data.filterLiteral=normal;
    for(const graph of [condition,filter]){
      expect(validateTextWorkflow(graph)).toBeNull();
      expect(readWorkflowTransfer(serializeDraft(graph)).ok).toBe(true);
    }
    await expect(globalRegistry.execute('Workflow.containsLiteral',{text,literal:normal},ctx,scope))
      .resolves.toMatchObject({success:true,output:true});
    await expect(globalRegistry.execute('Workflow.filterLines',{text,literal:normal},ctx,scope))
      .resolves.toMatchObject({success:true,output:'prefix'+normal+'suffix'});
    expect(prompt).toHaveBeenCalledTimes(2);
  });

  it('executes each exact additional copy with fresh consent, snapshots count and preserves original text including LF/spaces', async () => {
    const calls:PermissionRequest[]=[];
    onRequest((req,respond)=>{
      calls.push(req);expect(req.onceOnly).toBe(true);
      expect(req.actionDescription).not.toContain('private-repeat-canary');
      respond({granted:true,scope:'always'}); // Must not remember approval.
    });
    permissionManager.addPermission({id:'test-workflow-remembered-permission',tool_category:'workflow:append-repeat-copy',
      granted:true,granted_at:0,scope:'always'});
    const text='  private-repeat-canary\r\nkeep ';
    const graph=repeatGraph(3);
    const progress:number[]=[];
    await expect(startTextWorkflow(graph,text,event=>{
      expect(event.expanded).toBe(true);
      expect(event.total).toBe(2);
      progress.push(event.step);
      graph.nodes[1].data.repeatCount=2; // Compiled count cannot change mid-run.
    }).outcome).resolves.toEqual({status:'text',output:[text,text,text].join('\n')});
    expect(progress).toEqual([1,2]);
    expect(calls.map(req=>req.toolName)).toEqual(['Workflow.appendRepeatCopy','Workflow.appendRepeatCopy']);
    expect(calls[0].actionDescription).toContain('Copy 2 of 3.');
    expect(calls[1].actionDescription).toContain('Copy 3 of 3.');
    calls.length=0;
    await expect(startTextWorkflow(repeatGraph(3,'ToolCall'),'two words').outcome).resolves.toEqual({status:'done',words:6});
    expect(calls.map(req=>req.toolName)).toEqual(['Workflow.appendRepeatCopy','Workflow.appendRepeatCopy','Utility.wordCount']);
    expect(globalRegistry.getByName('Workflow.appendRepeatCopy')).toBeUndefined();
    const logs=(await auditService.getLogs()).filter(log=>log.session_id==='local-text-workflow');
    expect(logs.some(log=>log.actor==='manual-workflow'&&log.tool_name==='Workflow.appendRepeatCopy'&&log.success)).toBe(true);
    expect(JSON.stringify(logs)).not.toContain('private-repeat-canary');
  });

  it('checks the whole configured repeated output before any append, accepts exactly 8192 text units, and separates copies with LF',async()=>{
    const prompt=vi.fn((_req:PermissionRequest,respond:(res:PermissionResponse)=>void)=>respond({granted:true,scope:'once'}));
    onRequest(prompt);
    const graph=repeatGraph(3);
    await expect(startTextWorkflow(graph,'x'.repeat(2731)).outcome)
      .resolves.toEqual({status:'failed',message:'Repeat text would exceed the workflow text limit.'});
    expect(prompt).not.toHaveBeenCalled();
    const exact='x'.repeat(2730);
    const actual=[exact,exact,exact].join('\n');
    expect(actual.length).toBe(MAX_WORKFLOW_INPUT);
    await expect(startTextWorkflow(graph,exact).outcome).resolves.toEqual({status:'text',output:actual});
    expect(prompt).toHaveBeenCalledTimes(2);
    const afterFilter=chain('FilterLines','Loop');
    afterFilter.nodes[1].data.filterLiteral='absent';
    afterFilter.nodes[2].data.repeatCount=3;
    await expect(startTextWorkflow(afterFilter,'text').outcome).resolves.toEqual({status:'text',output:'\n\n'});
  });

  it('selects only the approved conditional repetition branch, and respects explicit ordered Join dependencies',async()=>{
    const calls:string[]=[];
    onRequest((req,respond)=>{calls.push(req.toolName);respond({granted:true,scope:'once'});});
    const graph=conditionalGraph();
    graph.nodes[2].type='Loop';graph.nodes[2].data.repeatCount=4;
    const progress:number[]=[];
    await expect(startTextWorkflow(graph,'not selected',event=>{
      expect(event.expanded).toBe(true);expect(event.conditional).toBe(true);expect(event.total).toBe(5);progress.push(event.step);
    }).outcome).resolves.toEqual({status:'text',output:'not-selected',condition:{selected:'otherwise',skippedSteps:1}});
    expect(progress).toEqual([1,5]);
    expect(calls).toEqual(['Workflow.containsLiteral','Utility.slugify']);
    calls.length=0;progress.length=0;
    await expect(startTextWorkflow(graph,'urgent',event=>progress.push(event.step)).outcome).resolves.toEqual({
      status:'text',output:'urgent\nurgent\nurgent\nurgent',condition:{selected:'match',skippedSteps:1}
    });
    expect(progress).toEqual([1,2,3,4]);
    expect(calls).toEqual(['Workflow.containsLiteral','Workflow.appendRepeatCopy','Workflow.appendRepeatCopy','Workflow.appendRepeatCopy']);
    calls.length=0;
    const join=joinedTextGraph();
    join.nodes[3].type='Loop';join.nodes[3].data.repeatCount=3;
    await expect(startTextWorkflow(join,'  Hello day ').outcome).resolves.toEqual({
      status:'text',output:'  Hello day \n  Hello day \n  Hello day \nhello-day'
    });
    expect(calls).toEqual(['Utility.slugify','Workflow.appendRepeatCopy','Workflow.appendRepeatCopy','Workflow.joinText']);
  });

  it('denies or cancels later append without a final or subsequent branch, and stale approval cannot execute on rerun',async()=>{
    const graph=repeatGraph(4,'ToolCall');
    const tool=vi.spyOn(getWorkflowTextTool('Workflow.appendRepeatCopy')!.tool,'execute');
    const count=vi.spyOn(getWorkflowTextTool('Utility.wordCount')!.tool,'execute');
    const deny=vi.fn((req:PermissionRequest,respond:(res:PermissionResponse)=>void)=>
      respond({granted:req.actionDescription.includes('Copy 2 of 4.'),scope:'once'}));
    onRequest(deny);
    try{
      await expect(startTextWorkflow(graph,'two words').outcome).resolves.toEqual({
        status:'failed',message:'Operation 2 (Repeat text (fixed count): copy 3 of 4) was denied. The workflow stopped without a final result.'
      });
      expect(tool).toHaveBeenCalledOnce();expect(count).not.toHaveBeenCalled();
      expect(deny).toHaveBeenCalledTimes(2);
      permissionManager.off('request',deny);
      const pending=vi.fn((req:PermissionRequest,respond:(res:PermissionResponse)=>void)=>{
        if(req.actionDescription.includes('Copy 2 of 4.'))respond({granted:true,scope:'once'});
      });
      onRequest(pending);
      const run=startTextWorkflow(graph,'two words');
      try{
        await vi.waitFor(()=>expect(pending).toHaveBeenCalledTimes(2));
        const [request,stale]=pending.mock.calls[1];
        expect(stopTextWorkflow(request.signal)).toBe(true);
        stale({granted:true,scope:'once'});
        await expect(run.outcome).resolves.toEqual({status:'cancelled'});
        expect(tool).toHaveBeenCalledTimes(2);expect(count).not.toHaveBeenCalled();
        permissionManager.off('request',pending);
        const fresh=vi.fn((_req:PermissionRequest,respond:(res:PermissionResponse)=>void)=>respond({granted:true,scope:'once'}));
        onRequest(fresh);
        stale({granted:true,scope:'once'});
        await expect(startTextWorkflow(graph,'two words').outcome).resolves.toEqual({status:'done',words:8});
        expect(fresh.mock.calls.map(([req])=>req.toolName)).toEqual([
          'Workflow.appendRepeatCopy','Workflow.appendRepeatCopy','Workflow.appendRepeatCopy','Utility.wordCount'
        ]);
        expect(tool).toHaveBeenCalledTimes(5);expect(count).toHaveBeenCalledOnce();
      }finally{run.stop();await run.outcome;}
    }finally{tool.mockRestore();count.mockRestore();}
  });

  it('rejects malformed append shapes, snapshots exact count/previous text before consent and rejects unexpected result',async()=>{
    const ctx={sessionId:'repeat-shape',workingDirectory:'',signal:new AbortController().signal,onProgress:()=>{}};
    const input={original:'private-original-canary',accumulated:'private-original-canary',copy:2,totalCopies:3};
    const request=vi.fn((req:PermissionRequest,respond:(res:PermissionResponse)=>void)=>{
      expect(req.actionDescription).toContain('Copy 2 of 3.');
      expect(req.actionDescription).not.toContain('private-original-canary');
      input.original='changed';input.accumulated='changed';input.totalCopies=4;
      respond({granted:true,scope:'once'});
    });
    onRequest(request);
    await expect(globalRegistry.execute('Workflow.appendRepeatCopy',input,ctx)).resolves.toMatchObject({success:false});
    let getter=0;const accessor={...input};Object.defineProperty(accessor,'copy',{enumerable:true,get(){getter++;return 2;}});
    for(const bad of [
      {...input,copy:1},{...input,copy:4},{...input,totalCopies:2.5},{...input,extra:true},
      {...input,accumulated:'not the original'}, {...input,copy:3},
      {original:'x'.repeat(4096),accumulated:'x'.repeat(4096),copy:2,totalCopies:2},accessor
    ])await expect(globalRegistry.execute('Workflow.appendRepeatCopy',bad,ctx,scope))
      .resolves.toMatchObject({success:false,error:'Invalid workflow text.'});
    expect(getter).toBe(0);expect(request).not.toHaveBeenCalled();
    await expect(globalRegistry.execute('Workflow.appendRepeatCopy',input,ctx,scope)).resolves.toMatchObject({success:true,output:'private-original-canary\nprivate-original-canary'});
    expect(request).toHaveBeenCalledOnce();
    permissionManager.off('request',request);
    const execute=vi.spyOn(globalRegistry,'execute').mockResolvedValueOnce({success:true,output:'wrong',duration_ms:0});
    try{
      await expect(startTextWorkflow(repeatGraph(2,'ToolCall'),'text').outcome)
        .resolves.toEqual({status:'failed',message:'Repeat text returned an unexpected copy.'});
      expect(execute).toHaveBeenCalledOnce();
    }finally{execute.mockRestore();}
  });

  const copyPairs = [2,3,4].flatMap(a=>[2,3,4].map(b=>[a,b] as const));
  const plannedRange = (first:number,count:number) => Array.from({length:count},(_,i)=>first+i);

  it.each(copyPairs)('checks mixed exclusive repeat branches and an independent leaf (copies %i/%i, both diagram orders)',async(matchCopies,otherCopies)=>{
    const calls:PermissionRequest[]=[];
    onRequest((req,respond)=>{
      calls.push(req);expect(req.onceOnly).toBe(true);
      respond({granted:true,scope:'always'});
    });
    permissionManager.addPermission({id:'test-workflow-remembered-permission',tool_category:'workflow:append-repeat-copy',
      granted:true,granted_at:0,scope:'always'});
    const budget=matchCopies+otherCopies; // Predicate + both planned append groups + independent count.
    const makeGraph=()=>{
      const graph=conditionalGraph();
      graph.nodes[2].type='Loop';graph.nodes[2].data.repeatCount=matchCopies;
      graph.nodes[3].type='Loop';graph.nodes[3].data.repeatCount=otherCopies;
      graph.nodes.push({id:'4',type:'ToolCall',position:{x:600,y:80},data:{label:'Independent count'}});
      graph.edges.push({id:'independent',source:'0',target:'4'});
      return graph;
    };
    for(const reverse of [false,true]){
      const graph=makeGraph();
      if(reverse){graph.nodes.reverse();graph.edges.reverse();}
      if(budget>MAX_WORKFLOW_STEPS){
        expect(validateTextWorkflow(graph)).toMatch(/at most 6 planned local operations/);
        for(const text of ['urgent note','URGENT note']){
          await expect(startTextWorkflow(graph,text).outcome).resolves.toMatchObject({status:'failed'});
        }
        expect(calls).toHaveLength(0);
        continue;
      }
      expect(validateTextWorkflow(graph)).toBeNull();
      for(const matched of [true,false]){
        calls.length=0;
        const text=matched?'urgent note':'URGENT note';
        const copies=matched?matchCopies:otherCopies;
        const progress:number[]=[];
        await expect(startTextWorkflow(graph,text,event=>{
          expect(event.expanded).toBe(true);expect(event.conditional).toBe(true);expect(event.total).toBe(budget);
          progress.push(event.step);
        }).outcome).resolves.toEqual({
          status:'branches',outputs:[
            {step:matched?2:3,label:'Repeat text (fixed count)',status:'text',output:Array(copies).fill(text).join('\n')},
            {step:4,label:'Word count',status:'done',words:2},
          ],condition:{selected:matched?'match':'otherwise',skippedSteps:1},
        });
        const positions=matched?plannedRange(2,copies-1):plannedRange(matchCopies+1,copies-1);
        expect(progress).toEqual([1,...positions,budget]);
        expect(calls.map(req=>req.toolName)).toEqual([
          'Workflow.containsLiteral',...Array(copies-1).fill('Workflow.appendRepeatCopy'),'Utility.wordCount'
        ]);
        const append=calls.filter(req=>req.toolName==='Workflow.appendRepeatCopy');
        expect(append).toHaveLength(copies-1);
        append.forEach((req,i)=>expect(req.actionDescription).toContain('Copy '+(i+2)+' of '+copies+'.'));
        expect(calls.length).toBeLessThanOrEqual(MAX_WORKFLOW_STEPS);
        expect(calls.every(req=>req.signal===calls[0].signal)).toBe(true);
      }
    }
  });

  const joinPairs=copyPairs.flatMap(([raw,slug])=>[false,true].map(terminal=>[raw,slug,terminal] as const));
  it.each(joinPairs)('checks ordered Join after two distinct fixed repeat branches (raw %i/slug %i/terminal %s)',async(rawCopies,slugCopies,terminal)=>{
    const calls:PermissionRequest[]=[];
    onRequest((req,respond)=>{calls.push(req);expect(req.onceOnly).toBe(true);respond({granted:true,scope:'once'});});
    const graph:WorkflowGraph={
      nodes:[
        {id:'0',type:'UserMessage',position:{x:0,y:0},data:{label:'Text input'}},
        {id:'1',type:'JoinText',position:{x:100,y:300},data:{label:'Join'}},
        {id:'2',type:'Loop',position:{x:0,y:130},data:{label:'Raw repeat',repeatCount:rawCopies}},
        {id:'3',type:'CreateSlug',position:{x:300,y:110},data:{label:'Slug'}},
        {id:'4',type:'Loop',position:{x:300,y:200},data:{label:'Slug repeat',repeatCount:slugCopies}},
      ],
      edges:[
        {id:'raw',source:'0',target:'2'},{id:'slug',source:'0',target:'3'},
        {id:'slugRepeat',source:'3',target:'4'},
        {id:'joinFirst',source:'4',target:'1',targetHandle:'first'},
        {id:'joinSecond',source:'2',target:'1',targetHandle:'second'},
      ],
    };
    if(terminal){
      graph.nodes.push({id:'5',type:'ToolCall',position:{x:100,y:410},data:{label:'Word count'}});
      graph.edges.push({id:'terminal',source:'1',target:'5'});
    }
    const budget=rawCopies+slugCopies+(terminal?1:0);
    const text='  Blue day  ';
    const expected=Array(slugCopies).fill('blue-day').join('\n')+'\n'+Array(rawCopies).fill(text).join('\n');
    for(const reverse of [false,true]){
      calls.length=0;
      if(reverse){graph.nodes.reverse();graph.edges.reverse();}
      if(budget>MAX_WORKFLOW_STEPS){
        expect(validateTextWorkflow(graph)).toMatch(/at most 6 planned local operations/);
        await expect(startTextWorkflow(graph,text).outcome).resolves.toMatchObject({status:'failed'});
        expect(calls).toHaveLength(0);
        continue;
      }
      expect(validateTextWorkflow(graph)).toBeNull();
      const progress:number[]=[];
      await expect(startTextWorkflow(graph,text,event=>{
        expect(event.total).toBe(budget);expect(event.expanded).toBe(true);
        progress.push(event.step);
      }).outcome).resolves.toEqual(terminal?{status:'done',words:2*rawCopies+slugCopies}:{status:'text',output:expected});
      expect(progress).toEqual(plannedRange(1,budget));
      expect(calls.map(req=>req.toolName)).toEqual([
        ...Array(rawCopies-1).fill('Workflow.appendRepeatCopy'),
        'Utility.slugify',...Array(slugCopies-1).fill('Workflow.appendRepeatCopy'),
        'Workflow.joinText',...(terminal?['Utility.wordCount']:[]),
      ]);
      expect(calls).toHaveLength(budget);
      const append=calls.filter(req=>req.toolName==='Workflow.appendRepeatCopy');
      const expectedPromptCounts=[
        ...plannedRange(2,rawCopies-1).map(i=>'Copy '+i+' of '+rawCopies+'.'),
        ...plannedRange(2,slugCopies-1).map(i=>'Copy '+i+' of '+slugCopies+'.'),
      ];
      append.forEach((req,i)=>expect(req.actionDescription).toContain(expectedPromptCounts[i]));
    }
  });

  it('rejects a condition plus Repeat plus ordered Join before any operation, even inside the six-operation budget',async()=>{
    const graph=conditionalGraph();
    graph.nodes[2].type='Loop';graph.nodes[2].data.repeatCount=2;
    graph.nodes[3].type='Loop';graph.nodes[3].data.repeatCount=2;
    graph.nodes.push({id:'4',type:'JoinText',position:{x:120,y:360},data:{label:'Forbidden merge'}});
    graph.edges.push({id:'first',source:'2',target:'4',targetHandle:'first'},{id:'second',source:'3',target:'4',targetHandle:'second'});
    const prompt=vi.fn();
    onRequest(prompt);
    expect(validateTextWorkflow(graph)).toMatch(/cannot include Join text/);
    for(const text of ['urgent','URGENT']){
      await expect(startTextWorkflow(graph,text).outcome).resolves.toMatchObject({status:'failed'});
    }
    expect(prompt).not.toHaveBeenCalled();
  });

  it('checks permission afresh even with a broad System or workflow grant and runs the real tool', async () => {
    for (const [id, category] of [['test-workflow-remembered-permission', 'workflow:word-count'], ['test-workflow-remembered-system', 'system:access']]) {
      permissionManager.addPermission({ id, tool_category: category, granted: true, granted_at: 0, scope: 'always' });
    }
    const listener = vi.fn((request: PermissionRequest, respond: (response: PermissionResponse) => void) => {
      expect(request.category).toBe('workflow:word-count');
      expect(request.onceOnly).toBe(true);
      expect(request.actionDescription).not.toContain('synthetic');
      respond({ granted: true, scope: 'once' });
    });
    onRequest(listener);
    await expect(startTextWorkflow(sampleGraph, 'synthetic words\nkeep counting').outcome).resolves.toEqual({ status: 'done', words: 4 });
    expect(listener).toHaveBeenCalledOnce();
  });

  it('denial and cancellation stop without returning a word count', async () => {
    const deny = vi.fn((_request: PermissionRequest, respond: (response: PermissionResponse) => void) =>
      respond({ granted: false, scope: 'once' }));
    onRequest(deny);
    await expect(startTextWorkflow(sampleGraph, 'halt here').outcome).resolves.toMatchObject({ status: 'failed' });
    expect(deny).toHaveBeenCalledOnce();
    permissionManager.off('request', deny);

    const pending = vi.fn();
    onRequest(pending);
    const run = startTextWorkflow(sampleGraph, 'stop here');
    await vi.waitFor(() => expect(pending).toHaveBeenCalledOnce());
    run.stop();
    await expect(run.outcome).resolves.toEqual({ status: 'cancelled' });
  });

  it('stops only its own pending workflow; late approvals cannot execute or affect another run', async () => {
    const pending = vi.fn((_request: PermissionRequest, _respond: (response: PermissionResponse) => void) => {});
    onRequest(pending);
    const wordCount = vi.spyOn(getWorkflowTextTool('Utility.wordCount')!.tool, 'execute');
    const first = startTextWorkflow(sampleGraph, 'must not run');
    let second: ReturnType<typeof startTextWorkflow> | undefined;
    try {
      await vi.waitFor(() => expect(pending).toHaveBeenCalledTimes(1));
      second = startTextWorkflow(sampleGraph, 'second run has words');
      await vi.waitFor(() => expect(pending).toHaveBeenCalledTimes(2));

      const [requestA, allowA] = pending.mock.calls[0];
      const [requestB, allowB] = pending.mock.calls[1];
      expect(requestA.signal).not.toBe(requestB.signal);
      expect(canStopTextWorkflow(requestA.signal)).toBe(true);
      expect(canStopTextWorkflow(requestB.signal)).toBe(true);
      expect(stopTextWorkflow(requestA.signal)).toBe(true);
      expect(canStopTextWorkflow(requestA.signal)).toBe(false);
      allowA({ granted: true, scope: 'once' }); // Stale UI reply after abort.
      await expect(first.outcome).resolves.toEqual({ status: 'cancelled' });
      expect(wordCount).not.toHaveBeenCalled();
      expect(stopTextWorkflow(requestA.signal)).toBe(false);
      expect(canStopTextWorkflow(requestB.signal)).toBe(true);

      allowB({ granted: true, scope: 'once' });
      await expect(second.outcome).resolves.toEqual({ status: 'done', words: 4 });
      expect(wordCount).toHaveBeenCalledOnce();
      expect(wordCount.mock.calls[0][0]).toEqual({ text: 'second run has words' });
      expect(canStopTextWorkflow(requestB.signal)).toBe(false);
      expect(stopTextWorkflow(requestB.signal)).toBe(false);
    } finally {
      first.stop();
      second?.stop();
      wordCount.mockRestore();
    }
  });

  it('cleans a mixed-newline Unicode list in order with fresh approval for each fixed local step', async () => {
    const graph = chain('TrimNonblankLines', 'DeduplicateLines');
    const requests: string[] = [];
    const input = '  Alpha \r\n \t\rAlpha\r\n alpha \nنقطة\nنقطة\r  🙂 \n Alpha';
    const expected = 'Alpha\nalpha\nنقطة\n🙂';
    permissionManager.addPermission({ id:'test-workflow-remembered-permission', tool_category:'workflow:trim-nonblank-lines',
      granted:true, granted_at:0, scope:'always' });
    permissionManager.addPermission({ id:'test-workflow-remembered-system', tool_category:'workflow:deduplicate-lines',
      granted:true, granted_at:0, scope:'always' });
    onRequest((req, respond) => {
      requests.push(req.toolName);
      expect(req.onceOnly).toBe(true);
      expect(req.actionDescription).not.toContain('نقطة');
      respond({granted:true, scope:'once'});
    });

    for (const run of [graph, parseDraft(serializeDraft(graph))!]) {
      await expect(startTextWorkflow(run, input).outcome).resolves.toEqual({status:'text',output:expected});
    }
    const counting = chain('TrimNonblankLines', 'DeduplicateLines', 'ToolCall');
    await expect(startTextWorkflow(counting, input).outcome).resolves.toEqual({status:'done',words:4});
    expect(requests).toEqual([
      'Workflow.trimNonblankLines','Workflow.deduplicateLines',
      'Workflow.trimNonblankLines','Workflow.deduplicateLines',
      'Workflow.trimNonblankLines','Workflow.deduplicateLines','Utility.wordCount',
    ]);
    for (const name of ['Workflow.trimNonblankLines','Workflow.deduplicateLines']) {
      expect(globalRegistry.getByName(name)).toBeUndefined();
      const logs = (await auditService.getLogs()).filter(log => log.session_id === 'local-text-workflow');
      expect(logs.some(log => log.actor === 'manual-workflow' && log.tool_name === name && log.success)).toBe(true);
      expect(JSON.stringify(logs)).not.toContain('نقطة');
    }
  });

  it('keeps exact spaces, case and first blank occurrence when deduplicating without trimming', async () => {
    onRequest((_req, respond) => respond({granted:true,scope:'once'}));
    await expect(startTextWorkflow(chain('DeduplicateLines'), ' a \r\nA\r a \n\nA\r').outcome)
      .resolves.toEqual({status:'text',output:' a \nA\n'});
    await expect(startTextWorkflow(chain('TrimNonblankLines'), ' \t a   b \r\n \t\r \u2003ب \u2003\n a   b').outcome)
      .resolves.toEqual({status:'text',output:'a   b\nب\na   b'});
    // The fixed implementation can return an empty string after a prior transform.
    await expect(startTextWorkflow(chain('CreateSlug','TrimNonblankLines','DeduplicateLines'), '---').outcome)
      .resolves.toEqual({status:'text',output:''});
  });

  it('never publishes partial list output after denial or cancellation and asks again on rerun', async () => {
    const graph = chain('TrimNonblankLines','DeduplicateLines','ToolCall');
    const deny = vi.fn((req: PermissionRequest, respond: (res: PermissionResponse) => void) =>
      respond({granted:req.toolName==='Workflow.trimNonblankLines',scope:'once'}));
    onRequest(deny);
    expect(await startTextWorkflow(graph,' a \n a \n b ').outcome).toEqual({
      status:'failed', message:expect.stringContaining('Step 2 (Remove duplicate lines) was denied'),
    });
    expect(deny.mock.calls.map(([req])=>req.toolName)).toEqual(['Workflow.trimNonblankLines','Workflow.deduplicateLines']);
    permissionManager.off('request',deny);
    const pending = vi.fn((req: PermissionRequest, respond: (res: PermissionResponse) => void) => {
      if (req.toolName==='Workflow.trimNonblankLines') respond({granted:true,scope:'once'});
    });
    onRequest(pending);
    const run = startTextWorkflow(graph,' a \n a \n b ');
    await vi.waitFor(()=>expect(pending).toHaveBeenCalledTimes(2));
    run.stop();
    await expect(run.outcome).resolves.toEqual({status:'cancelled'});
    expect(pending).toHaveBeenCalledTimes(2);
    permissionManager.off('request',pending);
    const allowed = vi.fn((_req: PermissionRequest, respond: (res: PermissionResponse) => void) =>
      respond({granted:true,scope:'once'}));
    onRequest(allowed);
    await expect(startTextWorkflow(graph,' a \n a \n b ').outcome).resolves.toEqual({status:'done',words:2});
    expect(allowed.mock.calls.map(([req])=>req.toolName)).toEqual(['Workflow.trimNonblankLines','Workflow.deduplicateLines','Utility.wordCount']);
  });

  it('keeps line cleanup workflow-only and rejects invalid shapes and over-limit input before approval', async () => {
    const prompt = vi.fn((_req: PermissionRequest, respond: (res: PermissionResponse) => void) => respond({granted:true,scope:'once'}));
    onRequest(prompt);
    const ctx = {sessionId:'line-cleanup-scope',workingDirectory:'',signal:new AbortController().signal,onProgress:()=>{}};
    for (const name of ['Workflow.trimNonblankLines','Workflow.deduplicateLines']) {
      await expect(globalRegistry.execute(name,{text:'sample'},ctx)).resolves.toMatchObject({success:false});
      for (const input of [{text:'a',extra:true},{text:17},{text:'x'.repeat(MAX_WORKFLOW_INPUT+1)}]) {
        await expect(globalRegistry.execute(name,input,ctx,scope)).resolves.toMatchObject({success:false,error:'Invalid workflow text.'});
      }
    }
    expect(prompt).not.toHaveBeenCalled();
    const boundary = 'x'.repeat(MAX_WORKFLOW_INPUT);
    await expect(startTextWorkflow(chain('TrimNonblankLines','DeduplicateLines'),boundary).outcome)
      .resolves.toEqual({status:'text',output:boundary});
    expect(prompt).toHaveBeenCalledTimes(2);
  });

  it('requires a valid configured literal before any workflow approval and interprets it literally, not as regex', async () => {
    const graph = chain('FilterLines');
    const listener = vi.fn((req: PermissionRequest, respond: (res: PermissionResponse) => void) => {
      expect(req.toolName).toBe('Workflow.filterLines');
      expect(req.onceOnly).toBe(true);
      expect(req.actionDescription).toContain('Matching literal: "[x].*".');
      expect(req.actionDescription).not.toContain('private-run-canary');
      respond({granted:true,scope:'once'});
    });
    onRequest(listener);
    expect(globalRegistry.getByName('Workflow.filterLines')).toBeUndefined();
    const wrongKind = chain('NormalizeWhitespace');
    wrongKind.nodes[1].data.filterLiteral = '[x].*';
    expect(validateTextWorkflow(wrongKind)).toMatch(/matching literal belongs only/);
    await expect(startTextWorkflow(wrongKind, 'one line').outcome).resolves.toMatchObject({status:'failed'});
    for (const filterLiteral of [undefined,'','x'.repeat(MAX_WORKFLOW_LITERAL+1),'a\nb','a\u202eb']) {
      graph.nodes[1].data.filterLiteral = filterLiteral;
      expect(validateTextWorkflow(graph)).toMatch(/Configure each Keep matching lines/);
      await expect(startTextWorkflow(graph,'one line').outcome).resolves.toMatchObject({status:'failed'});
    }
    expect(listener).not.toHaveBeenCalled();
    graph.nodes[1].data.filterLiteral = '[x].*';
    const input = ' private-run-canary [x].*  \r\n[x] different\r\n  [x].*\n[X].*';
    const run = startTextWorkflow(graph,input,()=>{ graph.nodes[1].data.filterLiteral = '[X].*'; });
    await expect(run.outcome).resolves.toEqual({status:'text',output:' private-run-canary [x].*  \n  [x].*'});
    expect(listener).toHaveBeenCalledOnce();
    const logs = (await auditService.getLogs()).filter(log=>log.session_id==='local-text-workflow');
    expect(logs.some(log=>log.actor==='manual-workflow'&&log.tool_name==='Workflow.filterLines'&&log.success)).toBe(true);
    expect(JSON.stringify(logs)).not.toContain('private-run-canary');
    expect(JSON.stringify(logs)).not.toContain('[x].*');
  });

  it('keeps empty, whitespace and duplicate line behavior deterministic with a bounded literal', async () => {
    onRequest((req,respond)=>{expect(req.onceOnly).toBe(true);respond({granted:true,scope:'once'});});
    const graph = chain('FilterLines');
    graph.nodes[1].data.filterLiteral=' a';
    await expect(startTextWorkflow(graph,' a\r\nA\r a\n no match').outcome)
      .resolves.toEqual({status:'text',output:' a\n a'});
    graph.nodes[1].data.filterLiteral='🙂';
    await expect(startTextWorkflow(graph,'🙂\n😃\r\n  🙂 ').outcome)
      .resolves.toEqual({status:'text',output:'🙂\n  🙂 '});
    graph.nodes[1].data.filterLiteral='x'.repeat(MAX_WORKFLOW_LITERAL);
    const max = 'x'.repeat(MAX_WORKFLOW_INPUT);
    await expect(startTextWorkflow(graph,max).outcome).resolves.toEqual({status:'text',output:max});
    const count = chain('FilterLines','ToolCall');
    count.nodes[1].data.filterLiteral='absent';
    await expect(startTextWorkflow(count,'three ordinary words').outcome).resolves.toEqual({status:'done',words:0});
  });

  it('snapshots the exact filter tool input before permission and rejects other fields or malformed literals', async () => {
    const context = {sessionId:'filter-shape',workingDirectory:'',signal:new AbortController().signal,onProgress:()=>{}};
    const input = {text:' keep original \nnew value',literal:'original'};
    const request = vi.fn((req: PermissionRequest, respond: (res: PermissionResponse) => void)=>{
      expect(req.actionDescription).toContain('Matching literal: "original".');
      expect(req.actionDescription).not.toContain('keep original');
      input.literal='new'; input.text='new value';
      respond({granted:true,scope:'once'});
    });
    onRequest(request);
    await expect(globalRegistry.execute('Workflow.filterLines',input,context)).resolves.toMatchObject({success:false});
    let getterCalls=0;
    const accessor={text:'word'};Object.defineProperty(accessor,'literal',{enumerable:true,get(){getterCalls++;return 'word'}});
    for(const bad of [{text:'a'}, {text:'a',literal:'',extra:true}, {text:'a',literal:9}, {text:'a',literal:'\r'},
      {text:'a',literal:'z'.repeat(MAX_WORKFLOW_LITERAL+1)}, {text:'z'.repeat(MAX_WORKFLOW_INPUT+1),literal:'z'},accessor]){
      await expect(globalRegistry.execute('Workflow.filterLines',bad,context,scope)).resolves.toMatchObject({success:false,error:'Invalid workflow text.'});
    }
    expect(getterCalls).toBe(0);
    expect(request).not.toHaveBeenCalled();
    await expect(globalRegistry.execute('Workflow.filterLines',input,context,scope))
      .resolves.toMatchObject({success:true,output:' keep original '});
    expect(request).toHaveBeenCalledOnce();
  });

  it('denying or stopping a configured filter prevents downstream work; rerun needs fresh approvals', async () => {
    const graph=chain('TrimNonblankLines','FilterLines','ToolCall');
    graph.nodes[2].data.filterLiteral='a';
    const deny=vi.fn((req:PermissionRequest,respond:(res:PermissionResponse)=>void)=>
      respond({granted:req.toolName!=='Workflow.filterLines',scope:'once'}));
    onRequest(deny);
    const text=' a \n b\n a ';
    await expect(startTextWorkflow(graph,text).outcome).resolves.toMatchObject({status:'failed',message:expect.stringContaining('Step 2 (Keep matching lines) was denied')});
    expect(deny.mock.calls.map(([req])=>req.toolName)).toEqual(['Workflow.trimNonblankLines','Workflow.filterLines']);
    permissionManager.off('request',deny);
    const pending=vi.fn((req:PermissionRequest,respond:(res:PermissionResponse)=>void)=>{
      if(req.toolName!=='Workflow.filterLines') respond({granted:true,scope:'once'});
    });
    onRequest(pending);
    const run=startTextWorkflow(graph,text);
    await vi.waitFor(()=>expect(pending).toHaveBeenCalledTimes(2));
    run.stop();
    pending.mock.calls[1][1]({granted:true,scope:'once'});
    await expect(run.outcome).resolves.toEqual({status:'cancelled'});
    expect(pending).toHaveBeenCalledTimes(2);
    permissionManager.off('request',pending);
    const approve=vi.fn((_req:PermissionRequest,respond:(res:PermissionResponse)=>void)=>respond({granted:true,scope:'once'}));
    onRequest(approve);
    await expect(startTextWorkflow(graph,text).outcome).resolves.toEqual({status:'done',words:2});
    expect(approve.mock.calls.map(([req])=>req.toolName)).toEqual(['Workflow.trimNonblankLines','Workflow.filterLines','Utility.wordCount']);
  });

  it('does not publish an unexpected filter result or execute the next step', async () => {
    const graph=chain('FilterLines','ToolCall');
    graph.nodes[1].data.filterLiteral='keep';
    const execute=vi.spyOn(globalRegistry,'execute').mockResolvedValueOnce({success:true,output:'wrong',duration_ms:0});
    try {
      await expect(startTextWorkflow(graph,'keep').outcome).resolves.toMatchObject({status:'failed',message:'Keep matching lines returned an unexpected result.'});
      expect(execute).toHaveBeenCalledOnce();
    } finally { execute.mockRestore(); }
  });

  it('selects Match or Otherwise according to the exact approved literal, with no approval or output from the unchosen subtree', async () => {
    const requests:string[]=[];
    const approved=vi.fn((req:PermissionRequest,respond:(res:PermissionResponse)=>void)=>{
      expect(req.onceOnly).toBe(true);requests.push(req.toolName);
      if(req.toolName==='Workflow.containsLiteral'){
        expect(req.actionDescription).toContain('Matching literal: "[x].*".');
        expect(req.actionDescription).not.toContain('private-condition-canary');
      }
      respond({granted:true,scope:'once'});
    });
    permissionManager.addPermission({ id:'test-workflow-remembered-permission', tool_category:'workflow:contains-literal',
      granted:true, granted_at:0, scope:'always' });
    onRequest(approved);
    expect(globalRegistry.getByName('Workflow.containsLiteral')).toBeUndefined();
    const graph=conditionalGraph('[x].*');
    graph.nodes.reverse();graph.edges.reverse(); // Stable graph order, not array insertion.
    const matched=await startTextWorkflow(graph,'  private-condition-canary [x].*  ',({step})=>{
      if(step===1)graph.nodes.find(n=>n.id==='1')!.data.conditionLiteral='changed';
    }).outcome;
    expect(matched).toEqual({status:'text',output:'private-condition-canary [x].*',condition:{selected:'match',skippedSteps:1}});
    expect(requests).toEqual(['Workflow.containsLiteral','Workflow.normalizeWhitespace']);
    requests.length=0;
    const otherwise=await startTextWorkflow(conditionalGraph('[x].*'),'[X] regex no match').outcome;
    expect(otherwise).toEqual({status:'text',output:'x-regex-no-match',condition:{selected:'otherwise',skippedSteps:1}});
    expect(requests).toEqual(['Workflow.containsLiteral','Utility.slugify']);
    const logs=(await auditService.getLogs()).filter(log=>log.session_id==='local-text-workflow');
    expect(logs.some(log=>log.actor==='manual-workflow'&&log.tool_name==='Workflow.containsLiteral'&&log.success)).toBe(true);
    expect(JSON.stringify(logs)).not.toContain('private-condition-canary');
    expect(JSON.stringify(logs)).not.toContain('[x].*');
  });

  it('propagates the selected guard through descendants while preserving independent forks and actual leaf ordering', async () => {
    const calls:string[]=[];
    const progress:number[]=[];
    onRequest((req,respond)=>{calls.push(req.toolName);respond({granted:true,scope:'once'});});
    const graph=conditionalForkGraph();
    await expect(startTextWorkflow(graph,' urgent  note ',event=>{
      expect(event.conditional).toBe(true);progress.push(event.step);
    }).outcome).resolves.toEqual({status:'branches',outputs:[
      {step:4,label:'Word count',status:'done',words:2},
      {step:5,label:'Remove duplicate lines',status:'text',output:' urgent  note '},
    ],condition:{selected:'match',skippedSteps:1}});
    expect(calls).toEqual(['Workflow.containsLiteral','Workflow.normalizeWhitespace','Utility.wordCount','Workflow.deduplicateLines']);
    expect(progress).toEqual([1,2,4,5]);
    calls.length=0;progress.length=0;
    await expect(startTextWorkflow(graph,'  URGENT  note ',event=>progress.push(event.step)).outcome).resolves.toEqual({
      status:'branches',outputs:[
        {step:3,label:'Create slug',status:'text',output:'urgent-note'},
        {step:5,label:'Remove duplicate lines',status:'text',output:'  URGENT  note '},
      ],condition:{selected:'otherwise',skippedSteps:2}
    });
    expect(calls).toEqual(['Workflow.containsLiteral','Utility.slugify','Workflow.deduplicateLines']);
    expect(progress).toEqual([1,3,5]);
  });

  it('denying the predicate or selected operation, cancellation and a fresh rerun do not expose partial or skipped outputs', async () => {
    const graph=conditionalForkGraph(), input='urgent note';
    const denied=vi.fn((req:PermissionRequest,respond:(res:PermissionResponse)=>void)=>respond({granted:false,scope:'once'}));
    onRequest(denied);
    await expect(startTextWorkflow(graph,input).outcome).resolves.toEqual({status:'failed',message:'Permission denied. Nothing was run.'});
    expect(denied.mock.calls.map(([req])=>req.toolName)).toEqual(['Workflow.containsLiteral']);
    permissionManager.off('request',denied);

    const selectedDenied=vi.fn((req:PermissionRequest,respond:(res:PermissionResponse)=>void)=>
      respond({granted:req.toolName==='Workflow.containsLiteral',scope:'once'}));
    onRequest(selectedDenied);
    await expect(startTextWorkflow(graph,input).outcome).resolves.toEqual({
      status:'failed',message:expect.stringContaining('Step 2 (Normalize whitespace) was denied')
    });
    expect(selectedDenied.mock.calls.map(([req])=>req.toolName)).toEqual(['Workflow.containsLiteral','Workflow.normalizeWhitespace']);
    permissionManager.off('request',selectedDenied);

    const pending=vi.fn((req:PermissionRequest,respond:(res:PermissionResponse)=>void)=>{
      if(req.toolName==='Workflow.containsLiteral')respond({granted:true,scope:'once'});
    });
    onRequest(pending);
    const run=startTextWorkflow(graph,input);
    await vi.waitFor(()=>expect(pending).toHaveBeenCalledTimes(2));
    run.stop();pending.mock.calls[1][1]({granted:true,scope:'once'});
    await expect(run.outcome).resolves.toEqual({status:'cancelled'});
    expect(pending).toHaveBeenCalledTimes(2);
    permissionManager.off('request',pending);

    const again=vi.fn((_req:PermissionRequest,respond:(res:PermissionResponse)=>void)=>respond({granted:true,scope:'once'}));
    onRequest(again);
    await expect(startTextWorkflow(conditionalGraph(),input).outcome).resolves.toMatchObject({
      status:'text',output:input,condition:{selected:'match',skippedSteps:1},
    });
    expect(again.mock.calls.map(([req])=>req.toolName)).toEqual(['Workflow.containsLiteral','Workflow.normalizeWhitespace']);
  });

  it('preserves a different-version draft while an approved predicate is cancelled; a compatible reload starts fresh', async () => {
    let raw: string | null = serializeDraft(conditionalGraph());
    const storage = {
      getItem: vi.fn((key:string)=>key===WORKFLOW_DRAFT_KEY ? raw : null),
      setItem: vi.fn((_key:string,value:string)=>{raw=value;}),
      removeItem: vi.fn((_key:string)=>{raw=null;}),
    };
    const opened = loadStoredDraft(storage);
    expect(opened.observation.kind).toBe('valid');
    const pending=vi.fn((req:PermissionRequest,respond:(res:PermissionResponse)=>void)=>{
      if(req.toolName==='Workflow.containsLiteral')respond({granted:true,scope:'once'});
    });
    onRequest(pending);
    const chosen = vi.spyOn(getWorkflowTextTool('Workflow.normalizeWhitespace')!.tool,'execute');
    const skipped = vi.spyOn(getWorkflowTextTool('Utility.slugify')!.tool,'execute');
    const run=startTextWorkflow(opened.graph,'urgent note');
    try {
      await vi.waitFor(()=>expect(pending).toHaveBeenCalledTimes(2));
      expect(pending.mock.calls.map(([req])=>req.toolName)).toEqual(['Workflow.containsLiteral','Workflow.normalizeWhitespace']);
      const future='{"version":2,"privateData":"future-version-private-canary"}';
      raw=future; // Another app version has saved while this prompt is pending.
      expect(saveStoredDraft(storage,opened.graph,opened.observation)).toMatchObject({ok:false,conflict:true,incompatibleVersion:true});
      expect(clearUnreadableDraft(storage)).toMatchObject({ok:false,conflict:true,incompatibleVersion:true});
      const incompatible=loadStoredDraft(storage);
      expect(incompatible.observation.kind).toBe('incompatible');
      expect(JSON.stringify(incompatible)).not.toContain('future-version-private-canary');
      expect(raw).toBe(future);
      expect(storage.setItem).not.toHaveBeenCalled();
      expect(storage.removeItem).not.toHaveBeenCalled();
      const stale=pending.mock.calls[1];
      expect(stopTextWorkflow(stale[0].signal)).toBe(true);
      stale[1]({granted:true,scope:'once'});
      await expect(run.outcome).resolves.toEqual({status:'cancelled'});
      expect(chosen).not.toHaveBeenCalled();
      expect(skipped).not.toHaveBeenCalled();
      expect(pending).toHaveBeenCalledTimes(2);
      permissionManager.off('request',pending);

      raw=serializeDraft(conditionalGraph('different'));
      const reloaded=loadStoredDraft(storage);
      expect(reloaded.observation.kind).toBe('valid');
      expect(reloaded.graph.nodes[1].data.conditionLiteral).toBe('different');
      const fresh=vi.fn((req:PermissionRequest,respond:(res:PermissionResponse)=>void)=>{
        expect(req.onceOnly).toBe(true);
        if(req.toolName==='Workflow.containsLiteral')expect(req.actionDescription).toContain('Matching literal: "different".');
        respond({granted:true,scope:'once'});
      });
      onRequest(fresh);
      stale[1]({granted:true,scope:'once'});
      await expect(startTextWorkflow(reloaded.graph,'urgent note').outcome).resolves.toEqual({
        status:'text',output:'urgent-note',condition:{selected:'otherwise',skippedSteps:1},
      });
      expect(fresh.mock.calls.map(([req])=>req.toolName)).toEqual(['Workflow.containsLiteral','Utility.slugify']);
      expect(chosen).not.toHaveBeenCalled();
      expect(skipped).toHaveBeenCalledOnce();
      expect(storage.setItem).not.toHaveBeenCalled();
    } finally {run.stop();chosen.mockRestore();skipped.mockRestore();}
  });

  it('cancels after a real approved branch result computes but before delayed delivery; a newer draft run is isolated', async () => {
    const graph=conditionalForkGraph();
    let raw:string|null=serializeDraft(graph);
    const storage={
      getItem:vi.fn((key:string)=>key===WORKFLOW_DRAFT_KEY?raw:null),
      setItem:vi.fn((_key:string,value:string)=>{raw=value;}),
    };
    const opened=loadStoredDraft(storage);
    const calls:PermissionRequest[]=[];
    onRequest((req,respond)=>{calls.push(req);expect(req.onceOnly).toBe(true);respond({granted:true,scope:'once'});});
    const count=vi.spyOn(getWorkflowTextTool('Utility.wordCount')!.tool,'execute');
    const dedup=vi.spyOn(getWorkflowTextTool('Workflow.deduplicateLines')!.tool,'execute');
    const slug=vi.spyOn(getWorkflowTextTool('Utility.slugify')!.tool,'execute');
    const originalWrite=auditService.writeLog.bind(auditService);
    let release!:()=>void;
    const pause=new Promise<void>(resolve=>{release=resolve;});
    let reachedDelivery=false;
    const audit=vi.spyOn(auditService,'writeLog').mockImplementation(async entry=>{
      const recorded=await originalWrite(entry); // Real sanitized audit entry.
      if(!reachedDelivery&&entry.actor==='manual-workflow'&&entry.event_type==='tool_execution_end'&&
          entry.tool_name==='Utility.wordCount'&&entry.success===true){
        reachedDelivery=true; // The actual local computation has completed; result not delivered yet.
        await pause;
      }
      return recorded;
    });
    const old=startTextWorkflow(opened.graph,'urgent note');
    let later:ReturnType<typeof startTextWorkflow>|undefined;
    try{
      await vi.waitFor(()=>expect(reachedDelivery).toBe(true));
      expect(count).toHaveBeenCalledOnce();
      expect(count.mock.calls[0][0]).toEqual({text:'urgent note'});
      expect(dedup).not.toHaveBeenCalled();
      expect(slug).not.toHaveBeenCalled();
      expect(calls.map(req=>req.toolName)).toEqual(['Workflow.containsLiteral','Workflow.normalizeWhitespace','Utility.wordCount']);
      const priorSignal=calls[0].signal;
      expect(calls.every(req=>req.signal===priorSignal)).toBe(true);
      expect(canStopTextWorkflow(priorSignal)).toBe(true);

      // Another editor writes a valid replacement while the prior result is
      // in flight. No cancelled run or old diagram may write over the new one.
      const replacement=serializeDraft(conditionalGraph('different'));
      raw=replacement;
      expect(saveStoredDraft(storage,opened.graph,opened.observation)).toMatchObject({ok:false,conflict:true});
      expect(storage.setItem).not.toHaveBeenCalled();
      expect(stopTextWorkflow(priorSignal)).toBe(true);
      expect(canStopTextWorkflow(priorSignal)).toBe(false);

      const reloaded=loadStoredDraft(storage);
      expect(reloaded.graph.nodes[1].data.conditionLiteral).toBe('different');
      later=startTextWorkflow(reloaded.graph,'fresh urgent text');
      await expect(later.outcome).resolves.toEqual({
        status:'text',output:'fresh-urgent-text',condition:{selected:'otherwise',skippedSteps:1},
      });
      expect(slug).toHaveBeenCalledOnce();
      expect(calls.slice(3).map(req=>req.toolName)).toEqual(['Workflow.containsLiteral','Utility.slugify']);
      expect(calls.slice(3).every(req=>req.signal!==priorSignal)).toBe(true);
      expect(raw).toBe(replacement);
      expect(storage.setItem).not.toHaveBeenCalled();

      release();
      await expect(old.outcome).resolves.toEqual({status:'cancelled'});
      expect(stopTextWorkflow(priorSignal)).toBe(false);
      expect(count).toHaveBeenCalledOnce();
      expect(dedup).not.toHaveBeenCalled();
      expect(slug).toHaveBeenCalledOnce();
      expect(calls).toHaveLength(5);
      expect(raw).toBe(replacement);
    }finally{
      old.stop();later?.stop();release();
      await Promise.all([old.outcome,later?.outcome]);
      audit.mockRestore();count.mockRestore();dedup.mockRestore();slug.mockRestore();
    }
  });

  it('stops during delivery of an actual approved repeat append, preserves an incompatible newer draft, and requires new run grants',async()=>{
    let raw:string|null=serializeDraft(repeatGraph(4,'ToolCall'));
    const storage={
      getItem:vi.fn((key:string)=>key===WORKFLOW_DRAFT_KEY?raw:null),
      setItem:vi.fn((_key:string,value:string)=>{raw=value;}),
      removeItem:vi.fn((_key:string)=>{raw=null;}),
    };
    const opened=loadStoredDraft(storage);
    const prompts:Array<[PermissionRequest,(res:PermissionResponse)=>void]>=[];
    onRequest((req,respond)=>{
      prompts.push([req,respond]);expect(req.onceOnly).toBe(true);
      respond({granted:true,scope:'once'});
    });
    const append=vi.spyOn(getWorkflowTextTool('Workflow.appendRepeatCopy')!.tool,'execute');
    const count=vi.spyOn(getWorkflowTextTool('Utility.wordCount')!.tool,'execute');
    const originalWrite=auditService.writeLog.bind(auditService);
    let release!:()=>void;
    const hold=new Promise<void>(resolve=>{release=resolve;});
    let deliveryPaused=false;
    const audit=vi.spyOn(auditService,'writeLog').mockImplementation(async entry=>{
      const logged=await originalWrite(entry);
      if(!deliveryPaused&&entry.actor==='manual-workflow'&&entry.event_type==='tool_execution_end'&&
          entry.tool_name==='Workflow.appendRepeatCopy'&&entry.success===true){
        deliveryPaused=true; // Real append computed; hold only delivery.
        await hold;
      }
      return logged;
    });
    const old=startTextWorkflow(opened.graph,'old private-repeat-race-canary');
    let newRun:ReturnType<typeof startTextWorkflow>|undefined;
    try{
      await vi.waitFor(()=>expect(deliveryPaused).toBe(true));
      expect(append).toHaveBeenCalledOnce();
      expect(append.mock.calls[0][0]).toEqual({
        original:'old private-repeat-race-canary',accumulated:'old private-repeat-race-canary',copy:2,totalCopies:4,
      });
      expect(count).not.toHaveBeenCalled();
      expect(prompts).toHaveLength(1);
      const [oldRequest,staleApproval]=prompts[0];
      expect(oldRequest.actionDescription).toContain('Copy 2 of 4.');
      const v2=JSON.stringify({...JSON.parse(serializeDraft(repeatGraph(3))),version:2,private:'future-repeat-canary'});
      raw=v2;
      expect(readWorkflowTransfer(v2)).toMatchObject({ok:false,incompatibleVersion:true});
      const incompatible=loadStoredDraft(storage);
      expect(incompatible.observation.kind).toBe('incompatible');
      expect(JSON.stringify(incompatible)).not.toContain('future-repeat-canary');
      expect(saveStoredDraft(storage,opened.graph,opened.observation)).toMatchObject({ok:false,conflict:true,incompatibleVersion:true});
      expect(clearUnreadableDraft(storage)).toMatchObject({ok:false,conflict:true,incompatibleVersion:true});
      expect(raw).toBe(v2);
      expect(storage.setItem).not.toHaveBeenCalled();expect(storage.removeItem).not.toHaveBeenCalled();

      expect(stopTextWorkflow(oldRequest.signal)).toBe(true);
      expect(canStopTextWorkflow(oldRequest.signal)).toBe(false);
      staleApproval({granted:true,scope:'always'});
      const v1=serializeDraft(repeatGraph(2,'ToolCall'));
      raw=v1; // Explicit compatible replacement and reload, not the cancelled task.
      const reloaded=loadStoredDraft(storage);
      expect(reloaded.graph.nodes[1].data.repeatCount).toBe(2);
      newRun=startTextWorkflow(reloaded.graph,'fresh words');
      await expect(newRun.outcome).resolves.toEqual({status:'done',words:4});
      expect(prompts.map(([req])=>req.toolName)).toEqual(['Workflow.appendRepeatCopy','Workflow.appendRepeatCopy','Utility.wordCount']);
      expect(prompts[1][0].actionDescription).toContain('Copy 2 of 2.');
      expect(prompts[1][0].signal).not.toBe(oldRequest.signal);
      expect(prompts[2][0].signal).toBe(prompts[1][0].signal);
      expect(append).toHaveBeenCalledTimes(2);expect(count).toHaveBeenCalledOnce();
      expect(count.mock.calls[0][0]).toEqual({text:'fresh words\nfresh words'});
      release();
      await expect(old.outcome).resolves.toEqual({status:'cancelled'});
      expect(stopTextWorkflow(oldRequest.signal)).toBe(false);
      expect(append).toHaveBeenCalledTimes(2);expect(count).toHaveBeenCalledOnce();expect(prompts).toHaveLength(3);
      expect(raw).toBe(v1);
      expect(storage.setItem).not.toHaveBeenCalled();expect(storage.removeItem).not.toHaveBeenCalled();
    }finally{
      old.stop();newRun?.stop();release();await Promise.all([old.outcome,newRun?.outcome]);
      audit.mockRestore();append.mockRestore();count.mockRestore();
    }
  });

  it('never runs malformed repeat drafts/imports or a legacy Loop without count; strict persistence rejects unexpected settings',async()=>{
    const prompt=vi.fn();
    onRequest(prompt);
    const graph=repeatGraph(3);
    for(const invalid of [undefined,null,'3',true,0,1,5,2.5,NaN,Infinity,-1]){
      const mutated=structuredClone(graph);
      Object.assign(mutated.nodes[1].data,{repeatCount:invalid});
      expect(validateTextWorkflow(mutated)).toMatch(/Configure each Repeat text/);
      await expect(startTextWorkflow(mutated,'safe text').outcome).resolves.toMatchObject({status:'failed'});
      const raw=serializeDraft(mutated);
      const read=readWorkflowTransfer(raw);
      if(invalid===undefined){
        expect(read.ok).toBe(true);
        if(!('graph' in read))throw Error(read.message);
        await expect(startTextWorkflow(read.graph,'safe text').outcome).resolves.toMatchObject({status:'failed'});
      }else{
        expect(read.ok).toBe(false);
        expect(parseDraft(raw)).toBeNull();
      }
    }
    const serialized=JSON.parse(serializeDraft(graph));
    for(const [key,value] of [['loopBody','arbitrary'],['iterations',[1,2]],['schedule','future'],['tool','command']] as const){
      serialized.nodes[1].data[key]=value;
      const raw=JSON.stringify(serialized);
      expect(readWorkflowTransfer(raw).ok).toBe(false);expect(parseDraft(raw)).toBeNull();
      delete serialized.nodes[1].data[key];
    }
    expect(prompt).not.toHaveBeenCalled();
  });

  it('discards an earlier independent leaf if the condition is later denied', async () => {
    const graph=conditionalGraph();
    graph.nodes.push({id:'00',type:'ToolCall',position:{x:100,y:350},data:{label:'Word count'}});
    graph.edges.push({id:'early-leaf',source:'0',target:'00'});
    const calls:string[]=[];
    onRequest((req,respond)=>{
      calls.push(req.toolName);
      respond({granted:req.toolName==='Utility.wordCount',scope:'once'});
    });
    await expect(startTextWorkflow(graph,'urgent note').outcome).resolves.toEqual({
      status:'failed',message:expect.stringContaining('If text contains) was denied'),
    });
    expect(calls).toEqual(['Utility.wordCount','Workflow.containsLiteral']);
  });

  it('fails closed on malformed predicate arguments, stale input edits and wrong predicate results', async () => {
    const context={sessionId:'condition-shape',workingDirectory:'',signal:new AbortController().signal,onProgress:()=>{}};
    const input={text:'private original text',literal:'original'};
    const listener=vi.fn((req:PermissionRequest,respond:(res:PermissionResponse)=>void)=>{
      expect(req.actionDescription).toContain('Matching literal: "original".');
      expect(req.actionDescription).not.toContain('private original text');
      input.literal='missing';input.text='changed';
      respond({granted:true,scope:'once'});
    });
    onRequest(listener);
    await expect(globalRegistry.execute('Workflow.containsLiteral',input,context)).resolves.toMatchObject({success:false});
    for(const invalid of [{text:'a'},{text:'a',literal:'',extra:true},{text:'a',literal:'\n'},
      {text:'a',literal:'x'.repeat(MAX_WORKFLOW_LITERAL+1)},{text:'x'.repeat(MAX_WORKFLOW_INPUT+1),literal:'x'}]){
      await expect(globalRegistry.execute('Workflow.containsLiteral',invalid,context,scope))
        .resolves.toMatchObject({success:false,error:'Invalid workflow text.'});
    }
    expect(listener).not.toHaveBeenCalled();
    await expect(globalRegistry.execute('Workflow.containsLiteral',input,context,scope)).resolves.toMatchObject({success:true,output:true});
    expect(listener).toHaveBeenCalledOnce();
    permissionManager.off('request',listener);
    for(const output of [false,'true',null]){
      const execute=vi.spyOn(globalRegistry,'execute').mockResolvedValueOnce({success:true,output,duration_ms:0});
      try{
        await expect(startTextWorkflow(conditionalGraph(),'urgent').outcome)
          .resolves.toEqual({status:'failed',message:'The condition returned an invalid decision.'});
        expect(execute).toHaveBeenCalledOnce();
      }finally{execute.mockRestore();}
    }
  });

  it('runs actual approved text transforms in edge order, and a rerun asks again', async () => {
    const requests: string[] = [];
    onRequest((request, respond) => {
      requests.push(request.toolName);
      expect(request.onceOnly).toBe(true);
      expect(request.actionDescription).not.toContain('Bright Day');
      respond({ granted: true, scope: 'always' }); // Even this response cannot remember a grant.
    });
    const graph = chain('NormalizeWhitespace', 'CreateSlug');
    graph.nodes.reverse();
    graph.edges.reverse();
    for (let run = 0; run < 2; run++) {
      await expect(startTextWorkflow(graph, ' \n Bright Day    Ahead  \t ').outcome)
        .resolves.toEqual({ status: 'text', output: 'bright-day-ahead' });
    }
    expect(requests).toEqual(['Workflow.normalizeWhitespace', 'Utility.slugify', 'Workflow.normalizeWhitespace', 'Utility.slugify']);
    await expect(startTextWorkflow(chain('NormalizeWhitespace'), '  Bright  Day 	 Ahead ').outcome)
      .resolves.toEqual({ status: 'text', output: 'Bright Day Ahead' });
    await expect(startTextWorkflow(chain('CreateSlug', 'ToolCall'), '---').outcome)
      .resolves.toEqual({ status: 'done', words: 0 });
    expect(globalRegistry.getByName('Workflow.normalizeWhitespace')).toBeUndefined();
    const logs = (await auditService.getLogs()).filter(log => log.session_id === 'local-text-workflow');
    expect(logs.some(log => log.actor === 'manual-workflow' && log.tool_name === 'Workflow.normalizeWhitespace' && log.success)).toBe(true);
    expect(logs.every(log => log.actor === 'manual-workflow')).toBe(true);
    expect(JSON.stringify(logs)).not.toContain('Bright Day');
  });

  it('denial or stop midway leaves no final result and never asks for later steps', async () => {
    const graph = chain('NormalizeWhitespace', 'CreateSlug', 'ToolCall');
    const blocked = vi.fn((request: PermissionRequest, respond: (response: PermissionResponse) => void) =>
      respond({ granted: request.toolName === 'Workflow.normalizeWhitespace', scope: 'once' }));
    onRequest(blocked);
    await expect(startTextWorkflow(graph, 'No partial output').outcome).resolves.toMatchObject({
      status: 'failed', message: expect.stringContaining('Step 2 (Create slug) was denied'),
    });
    expect(blocked.mock.calls.map(([request]) => request.toolName)).toEqual(['Workflow.normalizeWhitespace','Utility.slugify']);
    permissionManager.off('request', blocked);
    const pending = vi.fn((request: PermissionRequest, respond: (response: PermissionResponse) => void) => {
      if (request.toolName === 'Workflow.normalizeWhitespace') respond({ granted: true, scope: 'once' });
    });
    onRequest(pending);
    const run = startTextWorkflow(graph, 'Stop after approved cleanup');
    await vi.waitFor(() => expect(pending).toHaveBeenCalledTimes(2));
    run.stop();
    await expect(run.outcome).resolves.toEqual({ status: 'cancelled' });
    expect(pending.mock.calls.map(([request]) => request.toolName)).toEqual(['Workflow.normalizeWhitespace','Utility.slugify']);
  });

  it('forks inputs by parent, uses stable dependency order, and returns only fully approved leaves', async () => {
    const requests: string[] = [];
    onRequest((request, respond) => {
      expect(request.onceOnly).toBe(true);
      requests.push(request.toolName);
      respond({ granted: true, scope: 'once' });
    });
    const graph = forkedTextGraph();
    graph.nodes.reverse();
    graph.edges.reverse();
    const expected = { status: 'branches', outputs: [
      { step: 3, label: 'Word count', status: 'done', words: 3 },
      { step: 4, label: 'Word count', status: 'done', words: 1 },
      { step: 5, label: 'Normalize whitespace', status: 'text', output: 'Bright Day Ahead' },
    ] };
    const task = startTextWorkflow(graph, ' \n Bright Day    Ahead \t ', ({step}) => {
      if (step === 1) graph.edges = []; // The started plan owns an immutable snapshot.
    });
    await expect(task.outcome).resolves.toEqual(expected);
    await expect(startTextWorkflow(forkedTextGraph(), 'Bright Day Ahead').outcome).resolves.toEqual(expected);
    const order = ['Workflow.normalizeWhitespace', 'Utility.slugify', 'Utility.wordCount',
      'Utility.wordCount', 'Workflow.normalizeWhitespace'];
    expect(requests).toEqual([...order, ...order]);
  });

  it('discards every branch result if a later sibling is denied or stopped', async () => {
    const graph = forkedTextGraph();
    let seen = 0;
    const deny = vi.fn((_request: PermissionRequest, respond: (response: PermissionResponse) => void) => {
      respond({ granted: ++seen < 4, scope: 'once' }); // One leaf already computed in memory.
    });
    onRequest(deny);
    const outcome = await startTextWorkflow(graph, 'Bright Day Ahead').outcome;
    expect(outcome).toEqual({ status: 'failed', message: expect.stringContaining('Step 4 (Word count) was denied') });
    expect(deny).toHaveBeenCalledTimes(4);
    permissionManager.off('request', deny);
    seen = 0;
    const pending = vi.fn((_request: PermissionRequest, respond: (response: PermissionResponse) => void) => {
      if (++seen < 4) respond({ granted: true, scope: 'once' });
    });
    onRequest(pending);
    const run = startTextWorkflow(graph, 'Bright Day Ahead');
    await vi.waitFor(() => expect(pending).toHaveBeenCalledTimes(4));
    run.stop();
    await expect(run.outcome).resolves.toEqual({ status: 'cancelled' });
    expect(pending).toHaveBeenCalledTimes(4);
  });

  it('runs ordered join only after both approved parents; ports, not execution order, determine output', async () => {
    const requests: string[] = [];
    permissionManager.addPermission({
      id: 'test-workflow-remembered-permission', tool_category: 'workflow:join-text',
      granted: true, granted_at: 0, scope: 'always',
    });
    onRequest((request, respond) => {
      expect(request.onceOnly).toBe(true);
      expect(request.actionDescription).not.toContain('Bright Day');
      requests.push(request.toolName);
      respond({ granted: true, scope: 'once' });
    });
    expect(globalRegistry.getByName('Workflow.joinText')).toBeUndefined();
    const graph = joinedTextGraph();
    graph.nodes.reverse(); graph.edges.reverse();
    await expect(startTextWorkflow(graph, '  Bright Day  Ahead  ', ({ step }) => {
      if (step === 1) graph.edges = []; // Executable graph is already compiled.
    }).outcome).resolves.toEqual({ status: 'text', output: 'Bright Day Ahead\nbright-day-ahead' });
    const flipped = joinedTextGraph();
    flipped.edges = flipped.edges.map(edge => ({ ...edge,
      targetHandle: edge.targetHandle === 'first' ? 'second' : edge.targetHandle === 'second' ? 'first' : edge.targetHandle }));
    await expect(startTextWorkflow(flipped, 'Bright Day Ahead').outcome)
      .resolves.toEqual({ status: 'text', output: 'bright-day-ahead\nBright Day Ahead' });
    const count = joinedTextGraph();
    count.nodes.push({ id: '4', type: 'ToolCall', position: { x: 0, y: 0 }, data: { label: 'Word count' } });
    count.edges.push({ id: 'count', source: '1', target: '4' });
    await expect(startTextWorkflow(count, 'Bright Day Ahead').outcome).resolves.toEqual({ status: 'done', words: 4 });
    const order = ['Utility.slugify','Workflow.normalizeWhitespace','Workflow.joinText'];
    expect(requests).toEqual([...order, ...order, ...order, 'Utility.wordCount']);
    const workflowLogs = (await auditService.getLogs()).filter(log => log.session_id === 'local-text-workflow');
    expect(workflowLogs.some(log => log.actor === 'manual-workflow' && log.tool_name === 'Workflow.joinText' && log.success)).toBe(true);
    expect(JSON.stringify(workflowLogs)).not.toContain('Bright Day Ahead');
  });

  it('discard all leaves on denied or cancelled join, even after an earlier branch completed', async () => {
    const graph = joinedTextGraph();
    graph.nodes.push({ id: '00', type: 'NormalizeWhitespace', position: { x: 0, y: 0 }, data: { label: 'Normalize whitespace' } });
    graph.edges.push({ id: 'early', source: '0', target: '00' });
    const denied = vi.fn((request: PermissionRequest, respond: (response: PermissionResponse) => void) =>
      respond({ granted: request.toolName !== 'Workflow.joinText', scope: 'once' }));
    onRequest(denied);
    await expect(startTextWorkflow(graph, 'Private synthetic phrase').outcome).resolves.toEqual({
      status: 'failed', message: expect.stringContaining('Step 4 (Join text) was denied'),
    });
    expect(denied.mock.calls.map(([request]) => request.toolName)).toEqual([
      'Workflow.normalizeWhitespace','Utility.slugify','Workflow.normalizeWhitespace','Workflow.joinText',
    ]);
    permissionManager.off('request', denied);
    const pending = vi.fn((request: PermissionRequest, respond: (response: PermissionResponse) => void) => {
      if (request.toolName !== 'Workflow.joinText') respond({ granted: true, scope: 'once' });
    });
    onRequest(pending);
    const run = startTextWorkflow(graph, 'Private synthetic phrase');
    await vi.waitFor(() => expect(pending).toHaveBeenCalledTimes(4));
    run.stop();
    await expect(run.outcome).resolves.toEqual({ status: 'cancelled' });
    expect(pending).toHaveBeenCalledTimes(4);
  });

  it('rejects combined oversized join before its approval and accepts the exact boundary', async () => {
    const requests: string[] = [];
    onRequest((request, respond) => {
      requests.push(request.toolName);
      respond({ granted: true, scope: 'once' });
    });
    const first = 'x'.repeat(MAX_WORKFLOW_INPUT / 2);
    await expect(startTextWorkflow(joinedTextGraph(), first).outcome).resolves.toMatchObject({
      status: 'failed', message: 'Join text would exceed the workflow text limit.',
    });
    expect(requests).toEqual(['Utility.slugify','Workflow.normalizeWhitespace']);
    const bounded = 'x'.repeat(MAX_WORKFLOW_INPUT / 2 - 1) + '!';
    await expect(startTextWorkflow(joinedTextGraph(), bounded).outcome).resolves.toEqual({
      status: 'text', output: bounded + '\n' + bounded.slice(0,-1),
    });
    expect(requests).toEqual(['Utility.slugify','Workflow.normalizeWhitespace',
      'Utility.slugify','Workflow.normalizeWhitespace','Workflow.joinText']);
  });

  it('keeps Join text local-only, validates exact fields, and snapshots inputs before waiting for consent', async () => {
    const ctx = { sessionId: 'join-shape-check', workingDirectory: '', signal: new AbortController().signal, onProgress: () => {} };
    const input = { first: 'First branch', second: 'Second branch' };
    const single = { text: '  One   branch  ' };
    const request = vi.fn((req: PermissionRequest, respond: (res: PermissionResponse) => void) => {
      if (req.toolName === 'Workflow.joinText') input.first = 'changed while waiting';
      else single.text = 'changed while waiting';
      respond({ granted: true, scope: 'once' });
    });
    onRequest(request);
    await expect(globalRegistry.execute('Workflow.joinText', input, ctx)).resolves.toMatchObject({ success: false });
    let getterCalls = 0;
    const accessor = { second: 'x' };
    Object.defineProperty(accessor, 'first', { enumerable: true, get: () => { getterCalls++; return 'x'; } });
    for (const invalid of [{ first: 'x' }, { first: 'x', second: 'y', text: 'z' },
      { first: 1, second: 'y' }, accessor, { first: 'x'.repeat(MAX_WORKFLOW_INPUT), second: '' }]) {
      await expect(globalRegistry.execute('Workflow.joinText', invalid, ctx, scope))
        .resolves.toMatchObject({ success: false, error: 'Invalid workflow text.' });
    }
    expect(getterCalls).toBe(0);
    expect(request).not.toHaveBeenCalled();
    await expect(globalRegistry.execute('Workflow.joinText', input, ctx, scope)).resolves.toMatchObject({
      success: true, output: 'First branch\nSecond branch',
    });
    await expect(globalRegistry.execute('Workflow.normalizeWhitespace', single, ctx, scope)).resolves.toMatchObject({
      success: true, output: 'One branch',
    });
    expect(request.mock.calls.map(([req]) => req.toolName)).toEqual(['Workflow.joinText','Workflow.normalizeWhitespace']);
  });

  it('stops if a step reports oversized output before a later step can run', async () => {
    const execute = vi.spyOn(globalRegistry, 'execute').mockResolvedValueOnce({
      success: true, output: 'x'.repeat(MAX_WORKFLOW_INPUT + 1), duration_ms: 0,
    });
    try {
      await expect(startTextWorkflow(chain('NormalizeWhitespace', 'ToolCall'), 'Short text').outcome)
        .resolves.toMatchObject({ status: 'failed', message: expect.stringContaining('oversized') });
      expect(execute).toHaveBeenCalledOnce();
    } finally { execute.mockRestore(); }
  });

  it('never lets an attachment read or other tool enter via the workflow scope', async () => {
    const prompt = vi.fn();
    onRequest(prompt);
    for (const tool of ['Attachments.readText', 'Workspace.createText', 'Utility.prettyJson']) {
      const result = await globalRegistry.execute(tool, { name: 'private.txt', text: 'never run' }, {
        sessionId: 'scope-regression',
        workingDirectory: '',
        onProgress: () => {},
        signal: new AbortController().signal,
      }, scope);
      expect(result).toMatchObject({ success: false, output: null, error: 'Unsupported workflow tool.' });
    }
    expect(prompt).not.toHaveBeenCalled();
  });
});
