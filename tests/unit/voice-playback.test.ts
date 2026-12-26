import { describe, expect, it, vi } from 'vitest';
import { VoicePlayback, voicePlaybackUnavailable } from '../../src/agent-core/voice/playback';

const clip=()=>new Blob([new Uint8Array(8044)],{type:'audio/wav'});
function fixture(){
  const players: Array<{
    preload:string;src:string;onended:((event:Event)=>void)|null;onerror:((event:Event)=>void)|null;
    play:ReturnType<typeof vi.fn>;pause:ReturnType<typeof vi.fn>;removeAttribute:ReturnType<typeof vi.fn>;
    load:ReturnType<typeof vi.fn>;resolve:()=>void;reject:(error:unknown)=>void;
  }>=[];
  const createPlayer=vi.fn(()=>{
    let resolve!:()=>void,reject!:(error:unknown)=>void;
    const pending=new Promise<void>((yes,no)=>{resolve=yes;reject=no;});
    const p={preload:'',src:'',onended:null as ((event:Event)=>void)|null,onerror:null as ((event:Event)=>void)|null,
      play:vi.fn(()=>pending),pause:vi.fn(),removeAttribute:vi.fn((name:string)=>{if(name==='src')p.src='';}),
      load:vi.fn(),resolve,reject};
    players.push(p);return p;
  });
  const createURL=vi.fn(()=> 'blob:synthetic-'+players.length);
  const revokeURL=vi.fn();
  const owner=new VoicePlayback({createPlayer:createPlayer as unknown as ()=>HTMLAudioElement,createURL,revokeURL});
  return {owner,players,createPlayer,createURL,revokeURL};
}
const settle=()=>Promise.resolve();
describe('local current-recording playback owner',()=>{
  it('does not create a player before explicit Play and only uses the exact bounded WAV',async()=>{
    const f=fixture(), state=vi.fn(), audio=clip();
    expect(f.createPlayer).not.toHaveBeenCalled();expect(f.createURL).not.toHaveBeenCalled();
    expect(f.owner.play(audio,()=>true,state)).toBe(true);
    expect(f.createURL).toHaveBeenCalledExactlyOnceWith(audio);
    const p=f.players[0];
    expect(p.preload).toBe('none');expect(p.play).toHaveBeenCalledTimes(1);
    expect(state.mock.calls).toEqual([['starting']]);
    expect(f.owner.play(audio,()=>true,state)).toBe(false); // no concurrent replay
    p.resolve();await settle();
    expect(state.mock.calls).toEqual([['starting'],['playing']]);
    p.onended?.(new Event('ended'));
    expect(p.pause).toHaveBeenCalled();expect(p.src).toBe('');expect(p.load).toHaveBeenCalled();
    expect(f.revokeURL).toHaveBeenCalledExactlyOnceWith('blob:synthetic-1');
    expect(state.mock.calls.at(-1)).toEqual(['idle',undefined]);
    f.owner.stop();expect(f.revokeURL).toHaveBeenCalledTimes(1);
  });
  it('stops/releases precisely the previous player and ignores its late play promise and callbacks',async()=>{
    const f=fixture(), old=vi.fn(), next=vi.fn();
    f.owner.play(clip(),()=>true,old);
    const first=f.players[0], lateEnded=first.onended;
    f.owner.stop();
    expect(first.src).toBe('');expect(first.pause).toHaveBeenCalledTimes(1);
    expect(f.revokeURL).toHaveBeenCalledExactlyOnceWith('blob:synthetic-1');
    f.owner.play(clip(),()=>true,next);
    const second=f.players[1];
    first.resolve();await settle();lateEnded?.(new Event('ended'));
    expect(old.mock.calls).toEqual([['starting']]);
    expect(second.src).toBe('blob:synthetic-2');expect(second.pause).not.toHaveBeenCalled();
    second.resolve();await settle();expect(next.mock.calls).toEqual([['starting'],['playing']]);
    f.owner.stop();
    expect(second.src).toBe('');expect(second.pause).toHaveBeenCalled();
    expect(f.revokeURL.mock.calls).toEqual([['blob:synthetic-1'],['blob:synthetic-2']]);
  });
  it('fails closed on ownership loss or a playback rejection, with no raw browser error',async()=>{
    const f=fixture(), status=vi.fn();let current=true;
    f.owner.play(clip(),()=>current,status);
    current=false;
    f.players[0].reject(Error('SYNTHETIC_DEVICE_SECRET'));await settle();
    expect(status.mock.calls).toEqual([['starting']]);
    expect(f.revokeURL).toHaveBeenCalledExactlyOnceWith('blob:synthetic-1');
    current=true;f.owner.play(clip(),()=>current,status);
    f.players[1].reject(Error('SYNTHETIC_DEVICE_SECRET'));await settle();
    expect(status.mock.calls.at(-1)).toEqual(['idle',voicePlaybackUnavailable]);
    expect(JSON.stringify(status.mock.calls)).not.toContain('SYNTHETIC_DEVICE_SECRET');
    expect(f.players[1].src).toBe('');
    expect(f.owner.play(clip(),()=>false,status)).toBe(false);
    expect(f.createPlayer).toHaveBeenCalledTimes(2);
  });
  it('rejects non-WAV/out-of-bounds clips without creating a player or URL',()=>{
    const f=fixture(), status=vi.fn();
    for(const b of [new Blob([], {type:'audio/wav'}),new Blob([new Uint8Array(8044)],{type:'text/plain'}),
      new Blob([new Uint8Array(960046)],{type:'audio/wav'}),new Blob([new Uint8Array(8045)],{type:'audio/wav'})]){
      expect(f.owner.play(b,()=>true,status)).toBe(false);
    }
    expect(f.createPlayer).not.toHaveBeenCalled();expect(f.createURL).not.toHaveBeenCalled();
    expect(status.mock.calls).toEqual(Array.from({length:4},()=>['idle',voicePlaybackUnavailable]));
  });
  it('releases on media error and safely handles a browser without a player or object URL',async()=>{
    const f=fixture(),status=vi.fn();
    f.owner.play(clip(),()=>true,status);
    f.players[0].onerror?.(new Event('error'));f.players[0].resolve();await settle();
    expect(status.mock.calls).toEqual([['starting'],['idle',voicePlaybackUnavailable]]);
    expect(f.revokeURL).toHaveBeenCalledTimes(1);
    const unavailable=new VoicePlayback({createPlayer:()=>{throw Error('RAW_FAILURE')},createURL:f.createURL,revokeURL:f.revokeURL});
    expect(unavailable.play(clip(),()=>true,status)).toBe(false);
    expect(status.mock.calls.at(-1)).toEqual(['idle',voicePlaybackUnavailable]);
    expect(f.createURL).toHaveBeenCalledTimes(1);
    const brokenURL=new VoicePlayback({createPlayer:f.createPlayer as unknown as ()=>HTMLAudioElement,
      createURL:()=>{throw Error('RAW_FAILURE')},revokeURL:f.revokeURL});
    expect(brokenURL.play(clip(),()=>true,status)).toBe(false);
    expect(f.players[1].pause).toHaveBeenCalled();expect(f.players[1].play).not.toHaveBeenCalled();
    expect(status.mock.calls.at(-1)).toEqual(['idle',voicePlaybackUnavailable]);
    expect(f.revokeURL).toHaveBeenCalledTimes(1);
  });
});
