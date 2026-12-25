import { describe, expect, it } from 'vitest';
import { voicePanelPlacement } from '../../src/components/voice/voicePanelPlacement';

describe('bounded non-modal voice setup placement',()=>{
  it('anchors to the same side above the composer at desktop minimum size',()=>{
    const actual=voicePanelPlacement({right:1100,top:570,bottom:612},1280,640);
    expect(actual).toEqual({left:780,width:320,maxHeight:550,bottom:78});
  });
  it('uses free room below a high anchor and shifts away from viewport edges',()=>{
    expect(voicePanelPlacement({right:40,top:25,bottom:65},600,480))
      .toEqual({left:12,width:320,maxHeight:395,top:73});
    expect(voicePanelPlacement({right:9999,top:25,bottom:65},600,480).left).toBe(268);
  });
  it('uses bounded viewport space if neither side fits the header and actions',()=>{
    expect(voicePanelPlacement({right:470,top:140,bottom:180},480,320))
      .toEqual({left:148,width:320,maxHeight:296,top:12});
    expect(voicePanelPlacement({right:180,top:100,bottom:150},200,240))
      .toEqual({left:12,width:176,maxHeight:216,top:12});
  });
  it('stays finite and inside the viewport over narrow, short and stale-anchor sizes',()=>{
    for(const width of [1,10,23,24,100,320,480,1280,1720])for(const height of [1,10,24,100,320,640,980]){
      for(const anchor of [{right:width+100,top:-5,bottom:height+9},{right:-400,top:height,bottom:height+40},{right:width/2,top:height/2,bottom:height/2+30},{right:NaN,top:Infinity,bottom:-Infinity}]){
        const p=voicePanelPlacement(anchor,width,height);
        expect(Object.values(p).every(Number.isFinite)).toBe(true);
        expect(p.width).toBeGreaterThan(0);
        expect(p.maxHeight).toBeGreaterThan(0);
        expect(p.left).toBeGreaterThanOrEqual(0);
        expect(p.left+p.width).toBeLessThanOrEqual(width);
        const top=p.top??height-p.bottom!-p.maxHeight;
        expect(top).toBeGreaterThanOrEqual(0);
        expect(top+p.maxHeight).toBeLessThanOrEqual(height);
      }
    }
  });
});
