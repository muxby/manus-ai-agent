import type {MouseEvent} from 'react';
/** Affirmative action only from the connected, exposed control in the
 * review that is still on screen. Enter/Space activate the focused button. */
export function trustedIntegrationClick(event:MouseEvent<HTMLButtonElement>,expected:HTMLButtonElement|null,
  host:HTMLElement|null,owns:()=>boolean):boolean{
  try{
    const button=event.currentTarget,native=event.nativeEvent;
    if(!native.isTrusted||button!==expected||button.disabled||!host?.isConnected||!host.contains(button)||
      !button.isConnected||document.hidden||!owns()||!button.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return false;
    const rect=button.getBoundingClientRect(),x=native.detail===0?(Math.max(rect.left,0)+Math.min(rect.right,innerWidth))/2:native.clientX,
      y=native.detail===0?(Math.max(rect.top,0)+Math.min(rect.bottom,innerHeight))/2:native.clientY;
    if(rect.width<=0||rect.height<=0||x<rect.left||x>rect.right||y<rect.top||y>rect.bottom||
      native.detail===0&&document.activeElement!==button)return false;
    const hit=document.elementFromPoint(x,y);
    return !!hit&&(hit===button||button.contains(hit))&&host.contains(button)&&owns();
  }catch{return false;}
}
