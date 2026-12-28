// Explicit in-editor navigation only: one confirmed Manual workflow panel
// can reveal its existing input. No tool, value/clipboard read, global
// scrolling, new input field or background focus path.
type Box=Readonly<{left:number;top:number;right:number;bottom:number}>;
type ScrollOffset=Readonly<{node:Element;left:number;top:number}>;
type Geometry=Readonly<{
  box:Box;bounds:Box;full:boolean;hit:boolean;viewport:readonly number[];
  chain:readonly ScrollOffset[];panelLeft:number;panelTop:number;maxTop:number;scrollable:boolean;
}>;
const finite=(n:number)=>Number.isFinite(n)&&Math.abs(n)<=100000;
const valid=(r:Box)=>[r.left,r.top,r.right,r.bottom].every(finite)&&r.right>r.left&&r.bottom>r.top;
const clipAxis=(value:string)=>/^(auto|scroll|hidden|clip|overlay)$/.test(value);
const fullyInside=(box:Box,bounds:Box)=>box.left>=bounds.left-1&&box.top>=bounds.top-1&&
  box.right<=bounds.right+1&&box.bottom<=bounds.bottom+1;
const visible=(el:Element)=>{
  const css=getComputedStyle(el);
  return !el.hasAttribute('hidden')&&el.getAttribute('aria-hidden')!=='true'&&!el.hasAttribute('inert')&&
    css.display!=='none'&&css.visibility==='visible'&&Number(css.opacity)>0;
};
function viewportBox(){
  const vv=window.visualViewport,w=innerWidth,h=innerHeight;
  if(vv&&(vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0))return;
  const stamp=[w,h,window.scrollX,window.scrollY,vv?.width??w,vv?.height??h,
    vv?.offsetLeft??0,vv?.offsetTop??0,vv?.scale??1];
  const bounds={left:0,top:0,right:Math.min(w,vv?.width??w),bottom:Math.min(h,vv?.height??h)};
  if(!stamp.every(finite)||!valid(bounds))return;
  return {stamp,bounds};
}
function clippedBox(node:HTMLElement){
  const viewport=viewportBox();
  if(!viewport||node.ownerDocument!==document||!node.isConnected||!visible(node))return;
  const box=node.getBoundingClientRect();
  if(!valid(box))return;
  let bounds=viewport.bounds;
  const chain:ScrollOffset[]=[];
  for(let parent=node.parentElement;parent;parent=parent.parentElement){
    if(chain.length>=64||!visible(parent)||![parent.scrollLeft,parent.scrollTop].every(finite))return;
    chain.push({node:parent,left:parent.scrollLeft,top:parent.scrollTop});
    const css=getComputedStyle(parent),r=parent.getBoundingClientRect();
    const left=r.left+parent.clientLeft,top=r.top+parent.clientTop;
    const right=left+parent.clientWidth,bottom=top+parent.clientHeight;
    if(![left,top,right,bottom].every(finite))return;
    bounds={
      left:clipAxis(css.overflowX)?Math.max(bounds.left,left):bounds.left,
      top:clipAxis(css.overflowY)?Math.max(bounds.top,top):bounds.top,
      right:clipAxis(css.overflowX)?Math.min(bounds.right,right):bounds.right,
      bottom:clipAxis(css.overflowY)?Math.min(bounds.bottom,bottom):bounds.bottom,
    };
  }
  if(!valid(bounds))return;
  const full=fullyInside(box,bounds),hit=full&&document.elementFromPoint(
    (box.left+box.right)/2,(box.top+box.bottom)/2)===node;
  return {box,bounds,full,hit,viewport:viewport.stamp,chain};
}
export function workflowControlVisibleHit(control:HTMLElement):boolean{
  try{const sample=clippedBox(control);return Boolean(sample?.full&&sample.hit);}
  catch{return false;}
}
function geometry(panel:HTMLElement,field:HTMLTextAreaElement):Geometry|undefined{
  if(field.parentElement!==panel||!panel.isConnected||!panel.matches('.react-flow__panel.top.right'))return;
  const sample=clippedBox(field);
  if(!sample||sample.chain[0]?.node!==panel)return;
  const panelLeft=panel.scrollLeft,panelTop=panel.scrollTop,maxTop=panel.scrollHeight-panel.clientHeight;
  if(![panelLeft,panelTop,maxTop].every(finite)||panelTop<0||maxTop<0||panelTop>maxTop+1)return;
  return {...sample,panelLeft,panelTop,maxTop,scrollable:/^(auto|scroll)$/.test(getComputedStyle(panel).overflowY)};
}
function sameOuter(a:Geometry,b:Geometry){
  return a.panelLeft===b.panelLeft&&a.maxTop===b.maxTop&&
    a.viewport.length===b.viewport.length&&a.viewport.every((value,i)=>value===b.viewport[i])&&
    a.chain.length===b.chain.length&&a.chain.every((row,i)=>row.node===b.chain[i].node&&
      (i===0||row.left===b.chain[i].left&&row.top===b.chain[i].top))&&
    a.bounds.left===b.bounds.left&&a.bounds.top===b.bounds.top&&a.bounds.right===b.bounds.right&&a.bounds.bottom===b.bounds.bottom;
}

/** The caller supplies the exact current result/editor owner. Only the
 * intended panel's vertical scroll position may change, at most once. */
export function revealWorkflowInput(panel:HTMLElement,field:HTMLTextAreaElement,current:()=>boolean):boolean{
  try{
    if(current()!==true)return false;
    const before=geometry(panel,field);
    if(!before||current()!==true)return false;
    let settled=before;
    if(!before.hit){
      // A covered field is not a reason to scroll, or to try another target.
      // If its whole box cannot fit in the usable panel, leave it to the
      // user to resize or scroll manually rather than claiming success.
      const {box,bounds}=before;
      if(before.full||!before.scrollable||box.left<bounds.left-1||box.right>bounds.right+1||
        box.bottom-box.top>bounds.bottom-bounds.top||before.maxTop<=0)return false;
      const center=bounds.top+(bounds.bottom-bounds.top-(box.bottom-box.top))/2;
      const desired=Math.max(0,Math.min(before.maxTop,before.panelTop+box.top-center));
      if(!finite(desired)||Math.abs(desired-before.panelTop)<1||current()!==true)return false;
      panel.scrollTop=desired;
      if(current()!==true)return false;
      const after=geometry(panel,field);
      if(!after||!sameOuter(before,after)||!after.full||!after.hit||current()!==true)return false;
      settled=after;
    }
    // User explicitly requested this action. Focus only a freshly reachable
    // input with preventScroll, and never scroll again or choose a fallback.
    const fresh=geometry(panel,field);
    if(!fresh||!fresh.full||!fresh.hit||!sameOuter(settled,fresh)||fresh.panelTop!==settled.panelTop||current()!==true)return false;
    field.focus({preventScroll:true});
    if(current()!==true||document.activeElement!==field)return false;
    const focused=geometry(panel,field);
    return Boolean(focused&&focused.full&&focused.hit&&sameOuter(fresh,focused)&&
      focused.panelTop===fresh.panelTop&&current()===true&&document.activeElement===field);
  }catch{return false;}
}
