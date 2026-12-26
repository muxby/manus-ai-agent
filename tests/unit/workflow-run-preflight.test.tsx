import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it} from 'vitest';
import {WorkflowRunPreflight} from '../../src/components/workflows/WorkflowRunPreflight';
import {previewTextWorkflow,validateTextWorkflow,MAX_WORKFLOW_STEPS} from '../../src/components/workflows/textWorkflow';
import {sampleGraph,type WorkflowGraph} from '../../src/components/workflows/workflowDraft';

describe('manual workflow preflight presentation',()=>{
  const render=(props:Partial<React.ComponentProps<typeof WorkflowRunPreflight>>={})=>renderToStaticMarkup(
    <WorkflowRunPreflight problem={null} running={false} modalOpen={false} hasInput={false}
      plan={previewTextWorkflow(sampleGraph)} showOrdinaryPlan={true} maxSteps={MAX_WORKFLOW_STEPS} {...props}/>);

  it('explains the empty-input blocker and exposes the real compiler plan without needing input text',()=>{
    expect(validateTextWorkflow(sampleGraph)).toBeNull();
    const html=render();
    expect(html).toContain('id="workflow-run-requirements" role="status"');
    expect(html).toContain('Enter input text to run this diagram.');
    expect(html).toContain('Planned local operations (1)');
    expect(html).toContain('aria-label="Planned local operation plan"');
    expect(html).toContain('<li>Word count</li>');
    expect(html).toContain('Each executed operation needs fresh approval.');
    expect(html).toContain('No run text or model is used.');
    expect(render({hasInput:true})).toContain('Ready to run locally. Each operation requires approval.');
  });
  it('blocks readiness on a refused paste without hiding the actual diagram problem',()=>{
    const inputProblem='Resolve the refused paste before running.';
    const html=render({hasInput:true,inputProblem});
    expect(html).toContain(inputProblem);
    expect(html).not.toContain('Ready to run locally');
    expect(html).toContain('Planned local operations (1)');
    expect(render({hasInput:true,inputProblem,problem:'Remove unsupported steps'})).toContain('Remove unsupported steps');
    expect(render({hasInput:true,inputProblem,running:true})).toContain('Workflow in progress.');
    expect(render({hasInput:true,inputProblem,modalOpen:true})).toContain('Close the editor dialog');
  });
  it('shows actual invalid diagram reason and never shows an obsolete supplied plan',()=>{
    const invalid:WorkflowGraph={...sampleGraph,nodes:[...sampleGraph.nodes,
      {id:'parallel',type:'Parallel',position:{x:0,y:0},data:{label:'pretend runnable'}}]};
    const problem=validateTextWorkflow(invalid);
    expect(problem).toContain('Remove unsupported steps');expect(previewTextWorkflow(invalid)).toEqual([]);
    const html=render({problem,hasInput:true});
    expect(html).toContain('Remove unsupported steps');expect(html).not.toContain('Planned local operation plan');
    expect(html).not.toContain('Ready to run locally');
  });
  it('makes busy and modal blockers explicit, while preserving one existing expanded-subflow plan elsewhere',()=>{
    expect(render({running:true})).toContain('Workflow in progress. Wait for its result or choose Stop Run.');
    expect(render({modalOpen:true})).toContain('Close the editor dialog before running the workflow.');
    expect(render({showOrdinaryPlan:false,hasInput:true})).not.toContain('Planned local operation plan');
  });
  it('shows the exact actual compiler ordering for exclusive alternatives and each repeat append',()=>{
    const graph:WorkflowGraph={nodes:[
      {id:'root',type:'UserMessage',position:{x:0,y:0},data:{label:'Input'}},
      {id:'condition',type:'Condition',position:{x:0,y:100},data:{label:'Condition',conditionLiteral:'flag'}},
      {id:'a-repeat',type:'Loop',position:{x:-50,y:200},data:{label:'Repeat',repeatCount:3}},
      {id:'b-trim',type:'TrimNonblankLines',position:{x:50,y:200},data:{label:'Trim'}},
    ],edges:[{id:'a',source:'root',target:'condition'},
      {id:'b',source:'condition',sourceHandle:'match',target:'a-repeat'},
      {id:'c',source:'condition',sourceHandle:'otherwise',target:'b-trim'}]};
    expect(validateTextWorkflow(graph)).toBeNull();
    const plan=previewTextWorkflow(graph);
    expect(plan).toEqual(['If text contains · literal "flag"','Match only · Repeat text (fixed count): copy 2 of 3',
      'Match only · Repeat text (fixed count): copy 3 of 3','Otherwise only · Trim nonblank lines']);
    const html=render({plan,hasInput:true});
    expect(html).toContain('Planned local operations (4)');
    expect(html).toContain('Both condition alternatives are listed; only the chosen branch runs.');
    expect(html.indexOf('copy 2 of 3')).toBeLessThan(html.indexOf('copy 3 of 3'));
    expect(html.indexOf('copy 3 of 3')).toBeLessThan(html.indexOf('Otherwise only · Trim nonblank lines'));
  });
  it('renders approved literal descriptors as inert text, never markup or run input',()=>{
    const label='Keep matching lines · literal "<img src=x onerror=alert(1)>"';
    const html=render({plan:[label]});
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');expect(html).not.toContain('<img');
  });
});
