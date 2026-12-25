/** Keep the non-modal voice panel within the app viewport, independently of
 * the composer's clipped/scrolling ancestors. No microphone or network use. */
export type VoicePanelPlacement=Readonly<{
  left:number;width:number;maxHeight:number;top?:number;bottom?:number;
}>;
type Anchor=Readonly<{right:number;top:number;bottom:number}>;
export function voicePanelPlacement(anchor:Anchor,viewportWidth:number,viewportHeight:number):VoicePanelPlacement {
  const finite=(value:number,fallback:number)=>Number.isFinite(value)?value:fallback;
  const width=Math.max(1,finite(viewportWidth,1)),height=Math.max(1,finite(viewportHeight,1));
  const margin=Math.min(12,Math.floor((Math.min(width,height)-1)/2)),gap=8;
  const panelWidth=Math.min(320,width-2*margin),availableHeight=height-2*margin;
  const clamp=(value:number,low:number,high:number)=>Math.min(high,Math.max(low,value));
  const left=clamp(finite(anchor.right,width-margin)-panelWidth,margin,width-margin-panelWidth);
  const upperEdge=clamp(finite(anchor.top,margin)-gap,margin,height-margin);
  const lowerEdge=clamp(finite(anchor.bottom,height-margin)+gap,margin,height-margin);
  const above=upperEdge-margin,below=height-margin-lowerEdge;
  // Prefer the existing above-composer placement when its controls can fit.
  // On a short viewport with neither side spacious, allow a bounded overlay;
  // its header/close and footer buttons stay separate from the scrolling help.
  const enough=Math.min(220,availableHeight);
  if(above>=enough)return {left,width:panelWidth,maxHeight:above,bottom:height-upperEdge};
  if(below>=enough)return {left,width:panelWidth,maxHeight:below,top:lowerEdge};
  return {left,width:panelWidth,maxHeight:availableHeight,top:margin};
}
