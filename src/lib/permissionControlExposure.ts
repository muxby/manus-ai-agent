// Shared exact native DOM exposure witness for reviewed permission controls.
// This is the existing file-permission check, moved unchanged so held child
// approval can recheck geometry after its last external registry callback.
// Strict top-layer proof for exact file and assigned utility review. Each actual inline fragment has its own
// viewport/clip/occlusion check; a union rectangle could include unrelated
// wrapped text. The textarea may scroll internally. A pointerless painted
// sibling is still a potential cover, even if elementFromPoint ignores it.
export function fileControlExposed(control:HTMLElement,root:HTMLDialogElement):boolean{
  const geometry=(element:Element)=>{
    const list=element.getClientRects();
    if(list.length>32)return;
    const rects=Array.from(list,rect=>({left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom,width:rect.width,height:rect.height}));
    return rects.every(rect=>Object.values(rect).every(Number.isFinite))?rects:undefined;
  };
  const sameRects=(a:ReturnType<typeof geometry>,b:ReturnType<typeof geometry>)=>
    !!a&&!!b&&a.length===b.length&&a.every((rect,index)=>{
      const next=b[index];return rect.left===next.left&&rect.top===next.top&&rect.right===next.right&&rect.bottom===next.bottom&&
        rect.width===next.width&&rect.height===next.height;
    });
  const exactModal=()=>{
    const dialogs=document.querySelectorAll('dialog[open],[role="dialog"][aria-modal="true"],[role="alertdialog"][aria-modal="true"]');
    return root.open&&root.matches(':modal')&&root.isConnected&&root.contains(control)&&dialogs.length===1&&dialogs[0]===root&&
      !Array.from(document.querySelectorAll('[popover]')).some(element=>element.matches(':popover-open'));
  };
  const visible=()=>!document.hidden&&document.visibilityState==='visible'&&document.hasFocus();
  try{
    if(!control.isConnected||control.ownerDocument!==document||!visible()||!exactModal())return false;
    const vv=window.visualViewport,w=window.innerWidth,h=window.innerHeight;
    if(![w,h].every(Number.isFinite)||w<=0||h<=0||vv&&(vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0||
      ![vv.width,vv.height].every(Number.isFinite)||vv.width<=0||vv.height<=0))return false;
    let left=0,top=0,right=Math.min(w,vv?.width??w),bottom=Math.min(h,vv?.height??h);
    const bounds=geometry(control);
    if(!bounds?.length||bounds.some(box=>box.width<=0||box.height<=0))return false;
    let reachedRoot=false,depth=0;
    for(let node:HTMLElement|null=control;node;node=node.parentElement){
      if(++depth>128||node.hidden||node.inert||node.hasAttribute('inert')||node.getAttribute('aria-hidden')?.trim().toLowerCase()==='true')return false;
      const css=getComputedStyle(node),scale=css.getPropertyValue('scale').trim(),rotate=css.getPropertyValue('rotate').trim(),
        zoom=css.getPropertyValue('zoom').trim(),perspective=css.getPropertyValue('perspective').trim(),path=css.getPropertyValue('offset-path').trim(),
        translate=css.getPropertyValue('translate').trim(),contentVisibility=css.getPropertyValue('content-visibility').trim();
      if(css.display==='none'||css.visibility!=='visible'||Number(css.opacity)!==1||css.pointerEvents==='none'||
        [css.filter,css.clipPath,css.getPropertyValue('mask-image'),css.getPropertyValue('-webkit-mask-image'),css.getPropertyValue('mask-border-source'),
          css.getPropertyValue('backdrop-filter'),css.getPropertyValue('-webkit-backdrop-filter')].some(value=>!!value&&value!=='none')||
        css.clip&&css.clip!=='auto'||contentVisibility&&contentVisibility!=='visible'||/(?:^|\s)(?:paint|strict|content)(?:\s|$)/.test(css.contain)||
        scale&&scale!=='none'&&!/^1(?: 1(?: 1)?)?$/.test(scale)||rotate&&rotate!=='none'&&rotate!=='0deg'||
        zoom&&zoom!=='normal'&&zoom!=='1'||perspective&&perspective!=='none'||path&&path!=='none'||
        translate&&translate!=='none'&&!/^0px(?: 0px(?: 0px)?)?$/.test(translate))return false;
      if(css.transform!=='none'){
        if(typeof DOMMatrixReadOnly!=='function')return false;
        const matrix=new DOMMatrixReadOnly(css.transform);
        if(!matrix.is2D||matrix.a!==1||matrix.b!==0||matrix.c!==0||matrix.d!==1)return false;
      }
      // Do not clip a scrollable textarea by its own content box. The
      // painted top-layer modal is the last actual ancestor clip.
      if(node!==control){
        const box=node.getBoundingClientRect(),x=box.left+node.clientLeft,y=box.top+node.clientTop;
        if(![x,y,node.clientWidth,node.clientHeight].every(Number.isFinite))return false;
        if(css.overflowX!=='visible'){left=Math.max(left,x);right=Math.min(right,x+node.clientWidth);}
        if(css.overflowY!=='visible'){top=Math.max(top,y);bottom=Math.min(bottom,y+node.clientHeight);}
      }
      if(node===root){reachedRoot=true;break;}
    }
    if(!reachedRoot||bounds.some(box=>box.left<left||box.top<top||box.right>right||box.bottom>bottom))return false;
    const unrelated=root.querySelectorAll('*');if(unrelated.length>128)return false;
    for(const other of unrelated){
      if(other===control||other.contains(control)||control.contains(other))continue;
      const boxes=geometry(other);if(!boxes)return false;
      if(boxes.some(box=>box.width>0&&box.height>0&&bounds.some(bound=>box.left<bound.right&&box.right>bound.left&&
        box.top<bound.bottom&&box.bottom>bound.top)))return false;
    }
    if(!bounds.every(box=>{
      const dx=Math.min(6,box.width/4),dy=Math.min(6,box.height/4);
      return [[box.left+dx,box.top+dy],[box.right-dx,box.top+dy],[box.left+dx,box.bottom-dy],[box.right-dx,box.bottom-dy],
        [(box.left+box.right)/2,(box.top+box.bottom)/2]].every(([x,y])=>{
        const hit=document.elementFromPoint(x,y);return !!hit&&control.contains(hit);
      });
    }))return false;
    const after=window.visualViewport;
    return exactModal()&&visible()&&control.isConnected&&sameRects(bounds,geometry(control))&&after===vv&&window.innerWidth===w&&window.innerHeight===h&&
      (!after||after.scale===1&&after.offsetLeft===0&&after.offsetTop===0&&bounds.every(box=>box.right<=Math.min(w,after.width)&&box.bottom<=Math.min(h,after.height)));
  }catch{return false;}
}
