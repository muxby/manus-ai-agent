// Local geometry only: retain a reader's existing tail intention across
// passive row/viewport measurement. This has no task, note or agent authority.
export type FeedScrollStamp=Readonly<{top:number;content:number;height:number;width:number;virtualSize:number}>;
export type ReaderIntent='none'|'away'|'toward'|'reader';

export function measureFeedScroll(el:Pick<HTMLElement,'scrollTop'|'scrollHeight'|'clientHeight'|'clientWidth'>,virtualSize:number):FeedScrollStamp|undefined{
  const {scrollTop:top,scrollHeight:content,clientHeight:height,clientWidth:width}=el;
  if(![top,content,height,width,virtualSize].every(n=>Number.isFinite(n)&&Math.abs(n)<=100_000_000)||
    height<=0||width<=0||content<height||virtualSize<0||top<0||top>content-height+1)return;
  return {top,content,height,width,virtualSize};
}

export function sameFeedSize(a:FeedScrollStamp,b:FeedScrollStamp):boolean{
  return a.content===b.content&&a.height===b.height&&a.width===b.width&&a.virtualSize===b.virtualSize;
}

export function distanceFromFeedTail(s:FeedScrollStamp):number{
  return Math.max(0,s.content-s.height-s.top);
}

// Only unchanged-size motion can stand in for a reader gesture (e.g. a
// native scrollbar or accessibility navigation). Layout/measurement alone
// must neither drop existing follow nor re-arm a reader's earlier position.
export function followAfterScroll(following:boolean,before:FeedScrollStamp|undefined,after:FeedScrollStamp,intent:ReaderIntent):boolean{
  if(intent==='away')return false;
  const movedUp=!!before&&after.top<before.top-1;
  const movedDown=!!before&&after.top>before.top+1;
  const same=!!before&&sameFeedSize(before,after);
  if(following)return !(movedUp&&(same||intent==='reader'));
  if(distanceFromFeedTail(after)>=100)return false;
  // Explicit down/end toward an already near tail may opt in even if
  // there is no further native scroll event at the clamped bottom.
  // Downward offset alone can be a passive browser adjustment. Only a
  // trusted toward gesture or an actual stable-size downward reader motion
  // may re-arm after reading away or an owner/visibility retirement.
  return intent==='toward'||(movedDown&&same&&intent==='reader');
}
