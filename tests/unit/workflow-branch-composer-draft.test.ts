import {describe,expect,it} from 'vitest';
import {captureWorkflowBranchText,branchDraftActionLabel,branchDraftReviewLabel,workflowBranchOwnerRecord} from '../../src/components/workflows/workflowBranchComposerDraft';

const text=(step:number,output:string,label='Normalize whitespace')=>({step,label,status:'text' as const,output});
const count=(step:number,words:number)=>({step,label:'Word count',status:'done' as const,words});
const completed=(outputs:unknown[])=>({status:'branches',outputs});

describe('one exact completed workflow branch draft source',()=>{
  it('selects one exact text leaf by distinct actual step and object, not by index or another branch text',()=>{
    let unrelatedReads=0;
    const first=new Proxy(text(2,'Other local branch.'),{get(target,key,receiver){
      if(key==='output'){unrelatedReads++;throw Error('Do not read another branch value');}
      return Reflect.get(target,key,receiver);
    }});
    const chosen=text(4,'  selected text α\n','Create slug'),done=count(5,3);
    const result=completed([first,chosen,done]);
    const receipt=captureWorkflowBranchText(result,4,chosen);
    expect(receipt?.text).toBe(chosen.output);expect(receipt?.branch).toBe(chosen);
    expect(receipt?.step).toBe(4);expect(receipt?.label).toBe('Create slug');
    expect(receipt?.current(result)).toBe(true);expect(unrelatedReads).toBe(0);
    expect(branchDraftActionLabel(4)).toBe('Review step 4 text for draft');
    expect(receipt&&branchDraftReviewLabel(receipt)).toBe('Selected completed branch: Step 4 · Create slug');
    expect(captureWorkflowBranchText(result,2,chosen)).toBeUndefined();
    expect(captureWorkflowBranchText(result,4,{...chosen})).toBeUndefined();
    expect(captureWorkflowBranchText(result,5,done)).toBeUndefined();
  });
  it('never turns a partial, scalar, duplicate, malformed, blank or unsafe branch into draft text',()=>{
    const selected=text(1,'valid branch');
    const other=text(2,'other branch');
    for(const result of [
      {status:'failed',outputs:[selected,other]}, {status:'cancelled',outputs:[selected,other]},
      {status:'text',output:selected.output},completed([selected]),completed([selected,text(1,'duplicate')]),
      completed([selected,text(0,'invalid')]),completed([selected,text(7,'invalid')]),
      completed([selected,{...other,unexpected:true}]),completed([selected,{...other,status:'unknown'}]),
      completed([selected,text(2,'other','bad\u202e label')]),
    ])expect(captureWorkflowBranchText(result,1,selected)).toBeUndefined();
    const sparse:unknown[]=[selected];sparse.length=2;
    expect(captureWorkflowBranchText(completed(sparse),1,selected)).toBeUndefined();
    let getterReads=0;
    const accessor={...other};
    Object.defineProperty(accessor,'output',{enumerable:true,get(){getterReads++;return 'not a data field';}});
    expect(captureWorkflowBranchText(completed([selected,accessor]),1,selected)).toBeUndefined();
    expect(getterReads).toBe(0);
    for(const bad of ['','  \n','hidden\u202e','a\rb','x'.repeat(2049),'🙂'.repeat(1025)]){
      const row=text(1,bad);
      expect(captureWorkflowBranchText(completed([row,other]),1,row)).toBeUndefined();
    }
  });
  it('observes only an exact unique workflow session record and not a same-ID substitute',()=>{
    const one={id:'branch-a'},other={id:'branch-b'};
    const state={view:'workflows',currentSessionId:'branch-a',sessions:[one,other]};
    expect(workflowBranchOwnerRecord(state)).toBe(one);
    const replacement={...one};
    expect(workflowBranchOwnerRecord({...state,sessions:[replacement,other]})).toBe(replacement);
    expect(workflowBranchOwnerRecord({...state,sessions:[one,replacement]})).toBeUndefined();
    expect(workflowBranchOwnerRecord({...state,view:'settings'})).toBeUndefined();
    expect(workflowBranchOwnerRecord({...state,currentSessionId:'missing'})).toBeUndefined();
    expect(workflowBranchOwnerRecord({...state,currentSessionId:'bad\u202e id'})).toBeUndefined();
    expect(workflowBranchOwnerRecord({...state,currentSessionId:null})).toBe(workflowBranchOwnerRecord({...state,currentSessionId:null}));
  });
  it('permanently retires a changed exact result, array, branch or selected value even after restoration',()=>{
    const selected=text(1,'chosen result'),other=text(2,'other result');
    const rows=[selected,other],result=completed(rows);
    const receipt=captureWorkflowBranchText(result,1,selected)!;
    expect(receipt.current(result)).toBe(true);
    selected.output='new result';expect(receipt.current(result)).toBe(false);
    selected.output='chosen result';expect(receipt.current(result)).toBe(false);
    const after=captureWorkflowBranchText(result,1,selected)!;
    result.outputs=[...rows];expect(after.current(result)).toBe(false);result.outputs=rows;
    expect(after.current(result)).toBe(false);
    const third=captureWorkflowBranchText(result,1,selected)!;
    rows[1]={...other};expect(third.current(result)).toBe(false);rows[1]=other;
    expect(third.current(result)).toBe(false);
    const fourth=captureWorkflowBranchText(result,1,selected)!;
    expect(fourth.current({...result})).toBe(false);expect(fourth.current(result)).toBe(false);
  });
});
