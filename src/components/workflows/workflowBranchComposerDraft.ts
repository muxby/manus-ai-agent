import {MAX_SUBWORKFLOW_OPERATIONS} from './workflowSubworkflow';
import {workflowResultDraftProblem} from './workflowResultComposerDraft';
import {composerDraftKey} from '../../lib/composerDrafts';

type Row=Readonly<{record:object;step:number;label:string;status:'done'|'text'}>;
type Snapshot=Readonly<{outcome:object;outputs:readonly unknown[];rows:readonly Row[]}>;
export type WorkflowBranchTextReceipt=Readonly<{
  branch:object;step:number;label:string;text:string;
  current:(outcome:unknown)=>boolean;
}>;
const ownData=(target:object,key:PropertyKey):PropertyDescriptor|undefined=>{
  const descriptor=Object.getOwnPropertyDescriptor(target,key);
  return descriptor&&Object.hasOwn(descriptor,'value')?descriptor:undefined;
};
function plain(value:unknown):value is object{
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
}
function snapshot(value:unknown):Snapshot|undefined{
  try{
    if(!plain(value)||ownData(value,'status')?.value!=='branches')return;
    const outputs:unknown=ownData(value,'outputs')?.value;
    if(!Array.isArray(outputs)||Object.getPrototypeOf(outputs)!==Array.prototype)return;
    const length:unknown=ownData(outputs,'length')?.value;
    if(typeof length!=='number'||!Number.isSafeInteger(length)||length<2||length>MAX_SUBWORKFLOW_OPERATIONS||
      Reflect.ownKeys(outputs).length!==length+1)return;
    const rows:Row[]=[],steps=new Set<number>();
    for(let index=0;index<length;index++){
      const descriptor=ownData(outputs,String(index));
      const row:unknown=descriptor?.value;
      if(!descriptor?.enumerable||!plain(row))return;
      const step:unknown=ownData(row,'step')?.value,label:unknown=ownData(row,'label')?.value,status:unknown=ownData(row,'status')?.value;
      if(typeof step!=='number'||!Number.isSafeInteger(step)||step<1||step>MAX_SUBWORKFLOW_OPERATIONS||steps.has(step)||
        typeof label!=='string'||!label||label.length>160||label!==label.trim()||
        /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\uD800-\uDFFF]/u.test(label)||(status!=='text'&&status!=='done'))return;
      const keys=Reflect.ownKeys(row);
      // Validate the shape, never read another branch's text/count value.
      const resultKey=status==='text'?'output':'words';
      if(keys.length!==4||!['step','label','status',resultKey].every(key=>keys.includes(key)&&!!ownData(row,key)?.enumerable))return;
      steps.add(step);rows.push(Object.freeze({record:row,step,label,status}));
    }
    return Object.freeze({outcome:value,outputs,rows:Object.freeze(rows)});
  }catch{return;}
}
function sameSnapshot(a:Snapshot,b:Snapshot):boolean{
  return a.outcome===b.outcome&&a.outputs===b.outputs&&a.rows.length===b.rows.length&&
    a.rows.every((row,index)=>{
      const next=b.rows[index];
      return row.record===next.record&&row.step===next.step&&row.label===next.label&&row.status===next.status;
    });
}

/** One successful genuinely selected completed text branch. No scan of
 * unselected branch values, partial/cancelled output or ordinal fallback.
 * The caller still owns the exact current run/editor and its visible review.
 */
export function captureWorkflowBranchText(outcome:unknown,step:unknown,expectedBranch:unknown):WorkflowBranchTextReceipt|undefined{
  try{
    if(typeof step!=='number'||!Number.isSafeInteger(step))return;
    const before=snapshot(outcome);
    if(!before)return;
    const selected=before.rows.find(row=>row.step===step);
    if(!selected||selected.record!==expectedBranch||selected.status!=='text')return;
    const text:unknown=ownData(selected.record,'output')?.value;
    if(typeof text!=='string'||workflowResultDraftProblem(text))return;
    let retired=false;
    const current=(value:unknown)=>{
      if(retired)return false;
      try{
        const after=snapshot(value);
        if(after&&sameSnapshot(before,after)&&ownData(selected.record,'output')?.value===text&&
          !workflowResultDraftProblem(text))return true;
      }catch{/* Any failed observed source state permanently retires this receipt. */}
      retired=true;return false;
    };
    if(!current(outcome))return;
    return Object.freeze({branch:selected.record,step:selected.step,label:selected.label,text,current});
  }catch{return;}
}

const newSessionOwner=Object.freeze({});
/** Compare only exact session record identity in delivered store states.
 * No title/history/credential/content read, and undefined is never an owner.
 */
export function workflowBranchOwnerRecord(state:unknown):object|undefined{
  try{
    if(!plain(state)||ownData(state,'view')?.value!=='workflows')return;
    const id:unknown=ownData(state,'currentSessionId')?.value;
    if(id===null)return newSessionOwner;
    if(typeof id!=='string'||composerDraftKey(id)===undefined)return;
    const sessions:unknown=ownData(state,'sessions')?.value;
    if(!Array.isArray(sessions))return;
    const length:unknown=ownData(sessions,'length')?.value;
    if(typeof length!=='number'||!Number.isSafeInteger(length)||length<1||length>2048)return;
    let owner:object|undefined;
    for(let i=0;i<length;i++){
      const row:unknown=ownData(sessions,String(i))?.value;
      if(!plain(row))return;
      const rowId:unknown=ownData(row,'id')?.value;
      if(typeof rowId!=='string'||!rowId)return;
      if(rowId===id){if(owner)return;owner=row;}
    }
    return owner;
  }catch{return;}
}

export const branchDraftActionLabel=(step:number)=>'Review step '+step+' text for draft';
export const branchDraftReviewLabel=(receipt:Pick<WorkflowBranchTextReceipt,'step'|'label'>)=>
  'Selected completed branch: Step '+receipt.step+' · '+receipt.label;

/** Read-only DOM proof for a real exposed branch trigger or exact current
 * modal review control. No DOM value getter/scroll/focus/input action here.
 * The visible modal textareas may themselves contain scrollable literal text.
 */
export function branchDraftControlExposed(control:HTMLElement):boolean{
  try{
    const viewport=()=>{
      const v=window.visualViewport,w=window.innerWidth,h=window.innerHeight;
      if(![w,h].every(Number.isFinite)||w<=0||h<=0||
        (v!=null&&(v.scale!==1||v.offsetLeft!==0||v.offsetTop!==0||![v.width,v.height].every(Number.isFinite)||v.width<=0||v.height<=0)))return;
      return {v,w,h,width:Math.min(w,v?.width??w),height:Math.min(h,v?.height??h)};
    };
    if(!control.isConnected||control.ownerDocument!==document||document.hidden||document.visibilityState!=='visible'||!document.hasFocus())return false;
    const before=viewport(),box=control.getBoundingClientRect();
    if(!before||control.getClientRects().length!==1||box.width<=0||box.height<=0||
      ![box.left,box.top,box.right,box.bottom].every(Number.isFinite))return false;
    let left=0,top=0,right=before.width,bottom=before.height;
    for(let node:HTMLElement|null=control,depth=0;node;node=node.parentElement){
      if(++depth>128||node.hidden||node.inert||node.hasAttribute('inert')||node.getAttribute('aria-hidden')?.trim().toLowerCase()==='true')return false;
      const style=getComputedStyle(node),opacity=Number(style.opacity);
      if(style.display==='none'||style.visibility!=='visible'||opacity!==1||
        style.getPropertyValue('content-visibility')==='hidden')return false;
      for(const property of ['clip-path','mask-image','-webkit-mask-image','filter']){
        const value=style.getPropertyValue(property);if(value&&value!=='none')return false;
      }
      const clip=style.getPropertyValue('clip');if(clip&&clip!=='auto')return false;
      if(node===control)continue;
      const containment=style.getPropertyValue('contain').split(/\s+/);
      const paint=containment.some(value=>value==='paint'||value==='strict'||value==='content')||
        style.getPropertyValue('content-visibility')==='auto';
      const clipX=paint||style.overflowX!=='visible',clipY=paint||style.overflowY!=='visible';
      if(!clipX&&!clipY)continue;
      // Client dimensions are layout values. Reject a scaled/rotated or
      // otherwise unverifiable clipping box; pure translation is harmless.
      const transform=style.transform,scale=style.getPropertyValue('scale').trim(),rotate=style.getPropertyValue('rotate').trim(),
        zoom=style.getPropertyValue('zoom').trim();
      if(scale&&scale!=='none'&&!/^1(?: 1(?: 1)?)?$/.test(scale)||rotate&&rotate!=='none'&&rotate!=='0deg'||
        zoom&&zoom!=='normal'&&zoom!=='1')return false;
      if(transform!=='none'){
        if(typeof DOMMatrixReadOnly!=='function')return false;
        const matrix=new DOMMatrixReadOnly(transform);
        if(!matrix.is2D||matrix.a!==1||matrix.b!==0||matrix.c!==0||matrix.d!==1)return false;
      }
      const rect=node.getBoundingClientRect(),x=rect.left+node.clientLeft,y=rect.top+node.clientTop;
      if(![x,y,node.clientWidth,node.clientHeight].every(Number.isFinite))return false;
      if(clipX){left=Math.max(left,x);right=Math.min(right,x+node.clientWidth);}
      if(clipY){top=Math.max(top,y);bottom=Math.min(bottom,y+node.clientHeight);}
    }
    if(box.left<left||box.top<top||box.right>right||box.bottom>bottom)return false;
    const dx=Math.min(6,box.width/4),dy=Math.min(6,box.height/4);
    const hits=[[box.left+dx,box.top+dy],[box.right-dx,box.top+dy],[box.left+dx,box.bottom-dy],[box.right-dx,box.bottom-dy],
      [(box.left+box.right)/2,(box.top+box.bottom)/2]].every(([x,y])=>{
        const hit=document.elementFromPoint(x,y);return !!hit&&control.contains(hit);
      });
    const after=viewport(),now=control.getBoundingClientRect();
    return hits&&!!after&&after.v===before.v&&after.w===before.w&&after.h===before.h&&after.width===before.width&&after.height===before.height&&
      now.left===box.left&&now.top===box.top&&now.right===box.right&&now.bottom===box.bottom&&control.isConnected&&
      !document.hidden&&document.visibilityState==='visible'&&document.hasFocus();
  }catch{return false;}
}
