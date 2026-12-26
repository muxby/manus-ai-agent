import {describe,expect,it} from 'vitest';
import {liveReplay,reconcileReplay,replayAction,replayIndex,replayTick} from '../../src/components/agent/timelineReplay';

const events=(...ids:string[])=>ids.map(id=>({id}));
const list=events('a','b','c');
const frame=(mode:'playing'|'paused',record:{id:string})=>({mode,eventId:record.id,record});

describe('read-only timeline replay modes and exact frame',()=>{
  it('starts at the first frame, pauses there, and resumes the same frame',()=>{
    const first=replayAction(liveReplay,list,'toggle');
    expect(first).toEqual(frame('playing',list[0]));
    const paused=replayAction(first,list,'toggle');
    expect(paused).toEqual(frame('paused',list[0]));
    expect(replayTick(paused,first,list)).toBe(paused);
    const resumed=replayAction(paused,list,'toggle');
    expect(resumed).toEqual(frame('playing',list[0]));
    expect(replayTick(resumed,resumed,list)).toEqual(frame('playing',list[1]));
  });
  it('steps from live to first, then exactly one frame and remains paused',()=>{
    const first=replayAction(liveReplay,list,'step');
    expect(first).toEqual(frame('paused',list[0]));
    const second=replayAction(first,list,'step');
    expect(second).toEqual(frame('paused',list[1]));
    expect(replayTick(second,second,list)).toBe(second);
    const playing=replayAction(second,list,'toggle');
    const third=replayAction(playing,list,'step');
    expect(third).toEqual(frame('paused',list[2]));
    expect(replayTick(third,playing,list)).toBe(third);
    expect(replayAction(third,list,'step')).toBe(third);
  });
  it('automatically advances only while playing and keeps the last frame inspectable',()=>{
    const first=replayAction(liveReplay,list,'toggle');
    const second=replayTick(first,first,list);
    const end=replayTick(second,second,list);
    expect(end).toEqual(frame('paused',list[2]));
    expect(replayTick(end,end,list)).toBe(end);
    expect(replayAction(end,list,'toggle')).toEqual(frame('playing',list[0]));
    expect(replayAction(end,list,'reset')).toBe(liveReplay);
    const only=events('only');
    expect(replayAction(liveReplay,only,'toggle')).toEqual(frame('paused',only[0]));
    expect(replayAction(liveReplay,[],'toggle')).toBe(liveReplay);
    expect(replayAction(liveReplay,[],'step')).toBe(liveReplay);
  });
  it('retains the exact record reference on append or reordering and exits on absent or ambiguous frames',()=>{
    const state=replayAction(replayAction(liveReplay,list,'step'),list,'step');
    const playing=replayAction(state,list,'toggle');
    expect(playing).toEqual(frame('playing',list[1]));
    if(playing.mode==='live')throw Error('Expected a selected replay record.');
    expect(playing.record).toBe(list[1]);
    expect(reconcileReplay(playing,[...list,...events('d')])).toBe(playing);
    expect(replayIndex(playing,[...events('x','y'),...list])).toBe(3);
    expect(replayTick(playing,playing,[list[2],list[1],list[0]])).toEqual(frame('paused',list[0]));
    expect(reconcileReplay(playing,[list[1]])).toEqual(frame('paused',list[1]));
    expect(reconcileReplay(playing,[list[0],list[2]])).toBe(liveReplay);
    expect(reconcileReplay(playing,[list[0],list[1],{id:'b'},list[2]])).toBe(liveReplay);
    expect(replayTick(playing,playing,[list[2],{id:'d'}])).toBe(liveReplay);
  });
  it('retires paused and playing cursors if last-wins deduplication replaces the selected record with the same ID',()=>{
    const paused=replayAction(replayAction(liveReplay,list,'step'),list,'step');
    const playing=replayAction(paused,list,'toggle');
    const replacement={...list[1]};
    expect(replacement).toEqual(list[1]);
    expect(replacement).not.toBe(list[1]);
    // Match the transcript store's last-wins deduplication while keeping the
    // other exact record references. An equal ID alone must not rebind.
    const replaced=[...new Map([...list,replacement].map(event=>[event.id,event])).values()];
    expect(replaced[0]).toBe(list[0]);
    expect(replaced[2]).toBe(list[2]);
    expect(replayIndex(paused,replaced)).toBe(-1);
    expect(replayIndex(playing,replaced)).toBe(-1);
    expect(reconcileReplay(paused,replaced)).toBe(liveReplay);
    expect(reconcileReplay(playing,replaced)).toBe(liveReplay);
    expect(replayTick(playing,playing,replaced)).toBe(liveReplay);
    const unrelated=[{...list[0]},list[1],list[2]];
    expect(reconcileReplay(paused,unrelated)).toBe(paused);
  });
  it('refuses an old timeout after a pause/resume ABA or reset and restart at the same ID',()=>{
    const original=replayAction(liveReplay,list,'toggle');
    const resumed=replayAction(replayAction(original,list,'toggle'),list,'toggle');
    const restarted=replayAction(replayAction(original,list,'reset'),list,'toggle');
    expect(resumed).toEqual(original);
    expect(restarted).toEqual(original);
    expect(resumed).not.toBe(original);
    expect(restarted).not.toBe(original);
    expect(replayTick(resumed,original,list)).toBe(resumed);
    expect(replayTick(restarted,original,list)).toBe(restarted);
    expect(replayTick(liveReplay,original,list)).toBe(liveReplay);
  });
});
