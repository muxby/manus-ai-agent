/** Narrow painted/reachable literal review guard for the selected text reader
 * and installed recipe cards. Not a global approval policy or an OS/pixel
 * attestation. Scrollable text need not all fit in the current viewport. */
type Axis={origin:number;size:number;offset:number;extent:number;clip:boolean;scroll:boolean};
type Axes={x:Axis;y:Axis};
const finite=(...n:number[])=>n.every(Number.isFinite);
const none=(v:string)=>!v||v==='none';
const userScroll=(v:string)=>/^(auto|scroll|overlay)$/.test(v);
const clipped=(v:string)=>v!=='visible';
const epsilon=1;
// An exact text fragment must fit into a user's reachable scroll range. An
// overflow-hidden/clip container is not treated as user-scrollable, even if
// arbitrary JavaScript could change its scroll position.
function reachable(start:number,size:number,axis:Axis):number|undefined{
  if(!axis.clip)return start;
  if(size>axis.size+epsilon||axis.size<=0)return;
  if(!axis.scroll)return start>=axis.origin-epsilon&&start+size<=axis.origin+axis.size+epsilon?start:undefined;
  const content=start-axis.origin+axis.offset,max=Math.max(0,axis.extent-axis.size);
  if(content< -epsilon||content+size>axis.extent+epsilon||axis.offset< -epsilon||axis.offset>max+epsilon)return;
  const lo=Math.max(0,content+size-axis.size),hi=Math.min(max,content);
  if(lo>hi+epsilon)return;
  const target=Math.min(hi,Math.max(lo,axis.offset));
  return axis.origin+content-target;
}
const emptyGenerated=(value:string)=>!value||value==='none'||value==='normal'||value==='""'||value==="''";
function transparent(value:string){
  const alpha=value.match(/(?:rgba\([^)]*,|\/)\s*([\d.]+)%?\s*\)$/i);
  return value==='transparent'||!!alpha&&Number(alpha[1])<=0;
}
function drawn(node:HTMLElement,actualText:boolean):boolean{
  const style=getComputedStyle(node);
  if(node.hidden||node.inert||node.hasAttribute('inert')||node.getAttribute('aria-hidden')?.trim().toLowerCase()==='true'||
    style.display==='none'||style.visibility!=='visible'||Number(style.opacity)!==1||style.pointerEvents==='none'||
    [style.filter,style.clipPath,style.getPropertyValue('mask-image'),style.getPropertyValue('-webkit-mask-image'),style.getPropertyValue('mask-border-source')].some(v=>!none(v))||
    style.clip&&style.clip!=='auto'||style.getPropertyValue('content-visibility')==='hidden'||
    /(?:^|\s)(?:paint|strict|content)(?:\s|$)/.test(style.contain))return false;
  const scale=style.getPropertyValue('scale').trim(),rotate=style.getPropertyValue('rotate').trim(),zoom=style.getPropertyValue('zoom').trim();
  if(scale&&scale!=='none'&&!/^1(?: 1(?: 1)?)?$/.test(scale)||rotate&&rotate!=='none'&&rotate!=='0deg'||
    zoom&&zoom!=='normal'&&zoom!=='1'||!none(style.perspective)||!none(style.getPropertyValue('offset-path')))return false;
  if(style.transform!=='none'){
    if(typeof DOMMatrixReadOnly!=='function')return false;const m=new DOMMatrixReadOnly(style.transform);
    if(!m.is2D||m.a!==1||m.b!==0||m.c!==0||m.d!==1)return false;
  }
  // Existing workspace ancestors can have empty decorative pseudos. Neither
  // the actual disclosure nor its ancestors may append generated text.
  for(const pseudo of ['::before','::after']){
    const generated=getComputedStyle(node,pseudo).content;
    if(actualText){if(generated&&generated!=='none'&&generated!=='normal')return false;}
    else if(!emptyGenerated(generated))return false;
  }
  if(actualText){
    const font=Number.parseFloat(style.fontSize),clamp=style.getPropertyValue('-webkit-line-clamp');
    if(!Number.isFinite(font)||font<8||transparent(style.color)||transparent(style.getPropertyValue('-webkit-text-fill-color'))||
      !emptyGenerated(style.content)||style.textOverflow==='ellipsis'||clamp&&clamp!=='none'&&clamp!=='0'||
      style.position==='fixed'||style.position==='sticky')return false;
  }
  return true;
}
export function exactSelectedDisclosure(host:HTMLElement|null,node:HTMLElement|null,text:string):boolean{
  try{
    const current=()=>!!host?.isConnected&&!!node?.isConnected&&host.contains(node)&&node.ownerDocument===document&&
      !document.hidden&&document.visibilityState==='visible'&&node.textContent===text&&
      Array.from(node.childNodes).every(child=>child.nodeType===Node.TEXT_NODE);
    if(!text||text.length>16384||!current()||!host||!node)return false;
    const viewport=window.visualViewport;
    if(viewport&&(viewport.scale!==1||viewport.offsetTop!==0||viewport.offsetLeft!==0))return false;
    const w=Math.min(innerWidth,viewport?.width??innerWidth),h=Math.min(innerHeight,viewport?.height??innerHeight);
    if(!finite(w,h)||w<=0||h<=0)return false;
    const axes:Axes[]=[];let depth=0,within=false;
    for(let el:HTMLElement|null=node;el;el=el.parentElement){
      if(++depth>128||!drawn(el,el===node))return false;if(el===host)within=true;
      const css=getComputedStyle(el),box=el.getBoundingClientRect();
      if(!finite(box.left,box.top,box.width,box.height,el.clientLeft,el.clientTop,el.clientWidth,el.clientHeight,el.scrollLeft,el.scrollTop,el.scrollWidth,el.scrollHeight))return false;
      // The body/root may have document scroll even with visible overflow;
      // all ordinary nested ancestors use their computed user-scrollability.
      const root=el===document.scrollingElement;
      const axis=(horizontal:boolean):Axis=>{
        const overflow=horizontal?css.overflowX:css.overflowY,size=horizontal?el!.clientWidth:el!.clientHeight,
          extent=horizontal?el!.scrollWidth:el!.scrollHeight,position=horizontal?el!.scrollLeft:el!.scrollTop;
        const scroll=(userScroll(overflow)||root&&overflow==='visible')&&extent>size;
        return {origin:root?0:horizontal?box.left+el!.clientLeft:box.top+el!.clientTop,size,extent,offset:position,clip:clipped(overflow)||root,scroll};
      };
      // Inline text (such as the reviewed URL code) has no client size, but
      // visible overflow means it introduces no clipping axis.
      axes.push({x:axis(true),y:axis(false)});
    }
    if(!within)return false;
    const range=document.createRange();range.selectNodeContents(node);
    const fragments=Array.from(range.getClientRects()).filter(r=>r.width>0&&r.height>0);
    if(!fragments.length||fragments.length>4096)return false;
    for(const fragment of fragments){
      let left=fragment.left,top=fragment.top,l=Math.max(0,fragment.left),r=Math.min(w,fragment.right),t=Math.max(0,fragment.top),b=Math.min(h,fragment.bottom);
      if(!finite(left,top,fragment.width,fragment.height))return false;
      for(const {x,y} of axes){
        const nextX=reachable(left,fragment.width,x),nextY=reachable(top,fragment.height,y);
        if(nextX===undefined||nextY===undefined)return false;left=nextX;top=nextY;
        if(x.clip){l=Math.max(l,x.origin);r=Math.min(r,x.origin+x.size);}
        if(y.clip){t=Math.max(t,y.origin);b=Math.min(b,y.origin+y.size);}
      }
      if(left< -epsilon||top< -epsilon||left+fragment.width>w+epsilon||top+fragment.height>h+epsilon)return false;
      // Check current exposed portions without requiring off-screen content
      // to be in view already. A normal scrollable preview remains usable.
      if(r-l>2&&b-t>2){const hit=document.elementFromPoint((l+r)/2,(t+b)/2);if(!hit||!node.contains(hit))return false;}
    }
    return current()&&window.visualViewport===viewport&&innerWidth>=w&&innerHeight>=h&&drawn(node,true);
  }catch{return false;}
}
