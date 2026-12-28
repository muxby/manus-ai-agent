import {expect,type Locator,type Page} from '@playwright/test';

// Existing positive discovery/prepare cases must establish the actual current
// visible action before one real click. A browser's center-clickable condition
// is not the product's full-control exposure proof. When a long report needs
// navigation, use bounded genuine wheel movement in the Settings scroller.
export async function clickExposedMcpAction(page:Page,control:Locator,mode:'positive'|'stale-inventory'='positive') {
  await expect(control).toHaveCount(1);
  await expect(control).toBeEnabled();
  const exact=await control.elementHandle();
  if(!exact)throw Error('Missing exact current MCP fixture action.');
  const probe=await exact.evaluateHandle(button=>{
    const originalArea=document.querySelector('#settings-content-area'),originalSection=button.closest('section');
    const originalRow=button.closest('[data-local-mcp-row]'),originalParent=button.parentElement;
    const sample=()=>{
    const area=document.querySelector('#settings-content-area');
    const section=button.closest('section');
    const invalid={ready:false,key:'',wheelKey:'',direction:0,amount:0,point:null as {x:number;y:number}|null,top:0,outer:[] as number[][]};
    if(!(button instanceof HTMLButtonElement)||!button.isConnected||button.disabled||button.type!=='button'||
      !(area instanceof HTMLElement)||area!==originalArea||document.querySelectorAll('#settings-content-area').length!==1||
      !section||section!==originalSection||!area.contains(section)||!section.contains(button)||
      !originalRow||button.closest('[data-local-mcp-row]')!==originalRow||button.parentElement!==originalParent||
      section.querySelector('h2')?.textContent!=='MCP Servers'||
      !button.matches('[data-local-mcp-discover],[data-local-mcp-prepare]')||
      document.hidden||document.visibilityState!=='visible'||!document.hasFocus()||
      document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]'))return invalid;
    const vw=window.visualViewport,w=innerWidth,h=innerHeight;
    if(![w,h].every(Number.isFinite)||w<=0||h<=0||
      (vw&&(vw.scale!==1||vw.offsetLeft!==0||vw.offsetTop!==0||![vw.width,vw.height].every(Number.isFinite)||vw.width<=0||vw.height<=0)))return invalid;
    const width=Math.min(w,vw?.width??w),height=Math.min(h,vw?.height??h),box=button.getBoundingClientRect();
    let l=0,t=0,r=width,b=height,valid=box.width>0&&box.height>0&&[box.left,box.top,box.right,box.bottom].every(Number.isFinite);
    const chain:unknown[][]=[];
    for(let node:HTMLElement|null=button;node;node=node.parentElement){
      if(chain.length>=128)return invalid;
      const css=getComputedStyle(node),q=node.getBoundingClientRect();
      const values=[q.left,q.top,q.right,q.bottom,node.clientLeft,node.clientTop,node.clientWidth,node.clientHeight,node.scrollLeft,node.scrollTop];
      if(!values.every(Number.isFinite)||node.hidden||node.inert||node.getAttribute('aria-hidden')==='true'||
        css.display==='none'||css.visibility!=='visible'||Number(css.opacity)!==1||
        [css.filter,css.clipPath,css.getPropertyValue('mask-image'),css.getPropertyValue('-webkit-mask-image')].some(value=>value&&value!=='none'))valid=false;
      chain.push([...values,css.overflowX,css.overflowY]);
      if(node===button)continue;
      const x=q.left+node.clientLeft,y=q.top+node.clientTop;
      if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowX)){l=Math.max(l,x);r=Math.min(r,x+node.clientWidth);}
      if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowY)){t=Math.max(t,y);b=Math.min(b,y+node.clientHeight);}
    }
    if(!valid||box.left<l||box.right>r)return invalid;
    const dx=Math.min(6,box.width/4),dy=Math.min(6,box.height/4);
    const fit=box.top>=t&&box.bottom<=b;
    const ready=fit&&[[box.left+dx,box.top+dy],[box.right-dx,box.top+dy],[box.left+dx,box.bottom-dy],
      [box.right-dx,box.bottom-dy],[(box.left+box.right)/2,(box.top+box.bottom)/2]].every(([x,y])=>{
        const hit=document.elementFromPoint(x,y);return !!hit&&button.contains(hit);
      });
    const outer:number[][]=[];
    for(let parent=area.parentElement;parent;parent=parent.parentElement)outer.push([parent.scrollLeft,parent.scrollTop]);
    outer.push([window.scrollX,window.scrollY]);
    const top=area.scrollTop,max=area.scrollHeight-area.clientHeight;
    const key=ready?JSON.stringify([width,height,chain,l,t,r,b]):'';
    if(ready)return {...invalid,ready:true,key,top,outer};
    // Only a bounded observed vertical clipping may request a real wheel.
    // No arbitrary fallback or DOM setter; all other conditions wait/fail.
    const areaBox=area.getBoundingClientRect(),ax=areaBox.left+area.clientLeft,ay=areaBox.top+area.clientTop,
      al=Math.max(0,ax),at=Math.max(0,ay),ar=Math.min(width,ax+area.clientWidth),ab=Math.min(height,ay+area.clientHeight);
    const direction=box.bottom>ab?1:box.top<at?-1:0;
    if(!direction||box.height>ab-at||!/^(auto|scroll|overlay)$/.test(getComputedStyle(area).overflowY)||
      ![top,max,al,at,ar,ab].every(Number.isFinite)||(direction>0?max-top:top)<=0)return {...invalid,top,outer};
    const point={x:al+Math.min(12,(ar-al)/4),y:(at+ab)/2};
    const first=document.elementFromPoint(point.x,point.y);
    let owned=!!first&&area.contains(first)&&ar>al&&ab>at;
    for(let node=first;owned&&node&&node!==area;node=node.parentElement){
      if(/^(auto|scroll|overlay)$/.test(getComputedStyle(node).overflowY)&&node.scrollHeight>node.clientHeight||
        node.matches('input,textarea,select,button,label,a[href],[contenteditable]:not([contenteditable="false"]),[role="button"],[role="textbox"],[role="combobox"],[tabindex]:not([tabindex="-1"])'))owned=false;
    }
    if(!owned)return {...invalid,top,outer};
    const overhang=direction>0?box.bottom-ab:at-box.top;
    const amount=direction*Math.max(1,Math.min(480,Math.ceil(overhang)+8,Math.ceil(direction>0?max-top:top)));
    const wheelKey=JSON.stringify([width,height,chain,l,t,r,b,al,at,ar,ab,top,max,outer,point,direction,amount]);
    return {...invalid,direction,amount,point,top,outer,wheelKey};
    };
    let listener:EventListener|null=null;
    let marker={calls:0,trusted:false,exact:false,connected:false,settledSame:false,retired:false};
    const cleanup=()=>{if(listener)button.removeEventListener('click',listener,true);listener=null;};
    return {sample,cleanup,result:()=>({...marker}),arm:(key:string)=>{
      cleanup();
      const current=sample();
      if(!current.ready||current.key!==key||!(button instanceof HTMLButtonElement))return false;
      marker={calls:0,trusted:false,exact:false,connected:false,settledSame:false,retired:false};
      listener=event=>{
        if(event.currentTarget!==button)return;
        marker.calls++;marker.trusted=event.isTrusted;
        marker.exact=event.target instanceof Node&&button.contains(event.target);
        const now=sample();
        marker.connected=button.isConnected&&originalRow?.isConnected===true&&originalSection?.isConnected===true;
        marker.settledSame=now.ready&&now.key===key;
        // Only the deliberately stale inventory negative can retire the
        // exact original DOM row during React capture. Never substitute it.
        marker.retired=!button.isConnected||originalRow?.isConnected===false;
      };
      button.addEventListener('click',listener,{capture:true,once:true});
      return true;
    }};
  }).catch(async error=>{await exact.dispose();throw error;});
  const sample=()=>probe.evaluate(handle=>handle.sample());
  const frame=()=>page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve())));
  try{
    for(let move=0;move<12;move++){
      const before=await sample();
      if(before.direction&&before.point){
        await page.mouse.move(before.point.x,before.point.y);
        const positioned=await sample();
        expect(positioned.direction).toBe(before.direction);
        expect(positioned.point).toEqual(before.point);expect(positioned.top).toBe(before.top);
        expect(positioned.outer).toEqual(before.outer);expect(positioned.amount).toBe(before.amount);
        expect(positioned.wheelKey).toBe(before.wheelKey);
        await page.mouse.wheel(0,positioned.amount);
        await expect.poll(async()=>{
          const after=await sample();
          return after.top!==positioned.top&&Math.sign(after.top-positioned.top)===positioned.direction&&
            JSON.stringify(after.outer)===JSON.stringify(positioned.outer);
        }).toBe(true);
        await frame();await frame();
        continue;
      }
      // Three consecutive frames of the exact fully exposed control.
      let needsScroll=false,settledKey='';
      await expect.poll(async()=>{
        const a=await sample();await frame();const b=await sample();await frame();const c=await sample();
        needsScroll=!!c.direction&&!!c.point;
        settledKey=a.ready&&b.ready&&c.ready&&a.key===b.key&&b.key===c.key?c.key:'';
        return needsScroll||!!settledKey;
      }).toBe(true);
      if(needsScroll)continue;
      expect(await probe.evaluate((handle,key)=>handle.arm(key),settledKey)).toBe(true);
      await exact.click();
      const marker=await probe.evaluate(handle=>handle.result());
      expect(marker).toMatchObject({calls:1,trusted:true,exact:true});
      if(mode==='positive')expect(marker).toMatchObject({connected:true,settledSame:true,retired:false});
      else expect((marker.connected&&marker.settledSame&&!marker.retired)||(!marker.connected&&marker.retired)).toBe(true);
      return;
    }
    throw Error('Current MCP fixture action did not become fully exposed after bounded wheel movement.');
  }finally{
    try{
      await probe.evaluate(handle=>handle.cleanup()).catch(()=>{});
      await probe.dispose();
    }finally{await exact.dispose();}
  }
}
