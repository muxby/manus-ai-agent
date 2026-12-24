import { afterEach, describe, expect, it, vi } from 'vitest';
import { permissionManager, type PermissionRequest, type PermissionResponse } from '../../src/agent-core/security/permissions';
import { auditService } from '../../src/agent-core/security/audit';
import { globalRegistry } from '../../src/tools/registry';
import { readWorkflowTransfer, writeWorkflowTransfer } from '../../src/components/workflows/workflowTransfer';
import { getWorkflowTextTool } from '../../src/tools/workflowTextTools';
import { MAX_WORKFLOW_LITERAL } from '../../src/lib/workflowLiteral';
import { MAX_WORKFLOW_STEPS, MAX_WORKFLOW_INPUT, canStopTextWorkflow, stopTextWorkflow, startTextWorkflow, validateTextWorkflow } from '../../src/components/workflows/textWorkflow';
import { type WorkflowGraph, type WorkflowNodeKind, parseDraft, sampleGraph, serializeDraft } from '../../src/components/workflows/workflowDraft';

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
