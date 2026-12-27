import { describe, expect, it } from 'vitest';
import { center, guideArrow, parseGuide } from '../../src/components/screen/freefallGuideGeometry';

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
  it('places endpoints at pixel centers and bends arrows upward in either direction', () => {
    expect(center({x:0,y:0})).toEqual({x:.5,y:.5});
    expect(center({x:959,y:639})).toEqual({x:959.5,y:639.5});
    const a={x:10.5,y:30.5}, b={x:60.5,y:30.5};
    expect(guideArrow(a,b)?.body).toBe('M 10.5 30.5 Q 35.5 20.5 60.5 30.5');
    expect(guideArrow(b,a)?.body).toBe('M 60.5 30.5 Q 35.5 20.5 10.5 30.5');
    expect(guideArrow(a,b)?.head).toContain(' L 60.5 30.5 L ');
    expect(guideArrow(a,a)).toBeNull();
  });
});
