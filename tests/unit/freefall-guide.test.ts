import { describe, expect, it } from 'vitest';
import { center, guideArrow, guideDrawProgress, guideStepBadge, GUIDE_BADGE_SIZE, GUIDE_DRAW_MS, parseGuide, parseGuidePoint } from '../../src/components/screen/freefallGuideGeometry';

describe('Freefall still-local guide', () => {
  it('accepts only a bounded whole route entirely inside the reviewed bitmap', () => {
    expect(parseGuide('move 0 0\r\nclick 959 639',960,640)).toEqual([
      {verb:'move',x:0,y:0},{verb:'click',x:959,y:639}
    ]);
    for(const bad of ['move 960 0','click 0 640','click -1 4','move 1.5 2','click 1e2 2',
      'click 1 2 right','double 1 2','type "abc"','open Calculator','move 1 2\npress Enter',
      'move 1 2\n','move 1 2\u2028','move 1 2\n\nclick 2 3',Array(7).fill('move 1 2').join('\n'),'x'.repeat(151)]) {
      expect(parseGuide(bad,960,640),bad).toBeNull();
    }
    for (const bad of [0, -1, 1.5, NaN, Infinity, 961]) expect(parseGuide('move 0 0',bad,50)).toBeNull();
    expect(parseGuide('move 0 0',20,641)).toBeNull();
  });
  it('parses one canonical typed image point with exactly the existing manual frame bounds',()=>{
    expect(parseGuidePoint('0 0',960,640)).toEqual({x:0,y:0});
    const last=parseGuidePoint('959 639',960,640);
    expect(last).toEqual({x:959,y:639});expect(Object.isFrozen(last)).toBe(true);
    expect(parseGuidePoint('1 0',2,1)).toEqual({x:1,y:0});
    for(const bad of ['', '0', '0 0 ', ' 0 0', '0  0', '00 0', '0 00', '-1 0', '+1 0', '1.0 0',
      '1e2 0', '1 2\n', '1 2\r', '1\t2', '１ 2', '1 ٢', '960 0', '0 640',
      '1 2\nclick 3 4', 'move 1 2', '1 2\u2028', '1 20000'])expect(parseGuidePoint(bad,960,640),bad).toBeNull();
    for(const [w,h] of [[0,1],[1,0],[1.5,1],[1,NaN],[961,640],[960,641]])expect(parseGuidePoint('0 0',w,h)).toBeNull();
    expect(parseGuidePoint('1 1',2,1)).toBeNull();
  });
  it('places endpoints at pixel centers and bends arrows upward in either direction', () => {
    expect(center({x:0,y:0})).toEqual({x:.5,y:.5});
    expect(center({x:959,y:639})).toEqual({x:959.5,y:639.5});
    const a={x:10.5,y:30.5}, b={x:60.5,y:30.5};
    expect(guideArrow(a,b)?.body).toBe('M 10.5 30.5 Q 35.5 20.5 60.5 30.5');
    expect(guideArrow(b,a)?.body).toBe('M 60.5 30.5 Q 35.5 20.5 10.5 30.5');
    expect(guideArrow(a,b)?.head).toContain(' L 60.5 30.5 L ');
    expect(guideArrow(a,a)).toBeNull();
  });

  it('directly places the numbered step badge on the original pixel center, never shifting an edge badge',()=>{
    expect(GUIDE_BADGE_SIZE).toBe(26);
    const first=guideStepBadge({x:0,y:0}),last=guideStepBadge({x:959,y:639});
    expect(first).toEqual({x:-12.5,y:-12.5,width:26,height:26,anchor:{x:.5,y:.5}});
    expect(last).toEqual({x:946.5,y:626.5,width:26,height:26,anchor:{x:959.5,y:639.5}});
    expect(Object.isFrozen(first)).toBe(true);expect(Object.isFrozen(first.anchor)).toBe(true);
    for(const point of [{x:0,y:0},{x:44,y:21},{x:959,y:639}]){
      const badge=guideStepBadge(point);
      expect({x:badge.x+badge.width/2,y:badge.y+badge.height/2}).toEqual(center(point));
    }
  });
  it('adapts Freefall shape draw progress with its fixed 0.45-second cubic ease-out and reduced-motion snap',()=>{
    expect(GUIDE_DRAW_MS).toBe(450);
    const times=[-1,0,112.5,225,337.5,450,900];
    expect(times.map(t=>guideDrawProgress(t,false))).toEqual([0,0,.578125,.875,.984375,1,1]);
    expect(times.map(t=>guideDrawProgress(t,true))).toEqual(times.map(()=>1));
    expect(guideDrawProgress(NaN,false)).toBe(1);
    expect(guideDrawProgress(Infinity,false)).toBe(1);
    expect(guideDrawProgress(-Infinity,false)).toBe(1);
  });
});
