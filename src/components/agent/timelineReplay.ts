// Read-only presentation state for the timeline's already recorded events.
// A cursor identifies one exact event record, not a shifting array position
// or another record that later reused the same normalized event ID.
type TimelineEvent = { readonly id: string };
export type TimelineReplay =
  | { readonly mode: 'live' }
  | { readonly mode: 'playing' | 'paused'; readonly eventId: string; readonly record: TimelineEvent };
export type ReplayAction = 'toggle' | 'step' | 'reset';
export const liveReplay: TimelineReplay = Object.freeze({mode:'live'});

export function replayIndex(state:TimelineReplay, events:readonly TimelineEvent[]):number {
  if(state.mode==='live')return -1;
  const first=events.findIndex(event=>event.id===state.eventId);
  // A missing, replaced or ambiguous record is not a valid replay frame.
  return first>=0 && events[first]===state.record &&
    events.findLastIndex(event=>event.id===state.eventId)===first ? first : -1;
}

export function reconcileReplay(state:TimelineReplay, events:readonly TimelineEvent[]):TimelineReplay {
  if(state.mode==='live')return state;
  const index=replayIndex(state,events);
  if(index<0)return liveReplay;
  if(state.mode==='playing'&&index===events.length-1)return {...state,mode:'paused'};
  return state;
}

function frameAt(events:readonly TimelineEvent[], index:number, mode:'playing'|'paused'):TimelineReplay {
  const event=events[index];
  if(!event)return liveReplay;
  return reconcileReplay({mode,eventId:event.id,record:event},events);
}

export function replayAction(state:TimelineReplay, events:readonly TimelineEvent[], action:ReplayAction):TimelineReplay {
  if(action==='reset'||events.length===0)return liveReplay;
  const current=reconcileReplay(state,events);
  const index=replayIndex(current,events);
  if(action==='step') {
    // From live, the first step shows the first frame. Every subsequent
    // step advances exactly once and remains paused, including the end.
    if(current.mode==='paused'&&index===events.length-1)return current;
    return frameAt(events,Math.min(index+1,events.length-1),'paused');
  }
  if(current.mode==='playing')return {...current,mode:'paused'};
  if(current.mode==='paused'&&index<events.length-1)return frameAt(events,index,'playing');
  // Starting from live or restarting an inspected last frame.
  return frameAt(events,0,'playing');
}

export function replayTick(
  current:TimelineReplay, expected:TimelineReplay, events:readonly TimelineEvent[],
):TimelineReplay {
  // A delayed timeout belonging to a replaced frame can't resume or skip
  // a manually paused, stepped or reset presentation.
  if(current!==expected||current.mode!=='playing')return current;
  const valid=reconcileReplay(current,events);
  if(valid.mode!=='playing')return valid;
  return frameAt(events,replayIndex(valid,events)+1,'playing');
}
