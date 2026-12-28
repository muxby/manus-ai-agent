import {describe,expect,it} from 'vitest';
import {pickOcrGuidePoint} from '../../src/components/screen/windowOcrGuidePoint';
import type {WindowOcrRegions,WindowOcrLineRect} from '../../src/components/screen/windowOcrRegions';

const box:WindowOcrLineRect={x0:10,y0:20,x1:20,y1:25};
const available=(rectangles:readonly WindowOcrLineRect[]=[box]):WindowOcrRegions=>
  ({width:100,height:80,status:'available',rectangles});

describe('current-frame OCR line geometry is inspection-only',()=>{
  it('uses one unique half-open box and a deterministic pixel center, never an original frame or desktop point',()=>{
    for(const picked of [{x:10,y:20},{x:19,y:24},{x:15,y:22}]){
      const result=pickOcrGuidePoint(available(),picked,100,80);
      expect(result).toEqual({index:0,rect:box,point:{x:14,y:22}});
      expect(Object.isFrozen(result)&&Object.isFrozen(result!.rect)&&Object.isFrozen(result!.point)).toBe(true);
    }
    expect(pickOcrGuidePoint(available([box,{x0:20,y0:20,x1:21,y1:21}]),{x:20,y:20},100,80))
      .toEqual({index:1,rect:{x0:20,y0:20,x1:21,y1:21},point:{x:20,y:20}});
  });
  it('refuses outside points, fractional/unsafe values, mismatched dimensions and incomplete recognition',()=>{
    for(const picked of [{x:20,y:24},{x:19,y:25},{x:-1,y:20},{x:10.5,y:20},{x:NaN,y:20},{x:10,y:Infinity}]){
      expect(pickOcrGuidePoint(available(),picked,100,80)).toBeNull();
    }
    expect(pickOcrGuidePoint(available(),{x:10,y:20},101,80)).toBeNull();
    for(const status of ['unavailable','limited'] as const){
      expect(pickOcrGuidePoint({...available(),status},{x:10,y:20},100,80)).toBeNull();
    }
  });
  it('refuses duplicates, overlapping selected lines (even outside the picked pixel), invalid/empty or oversized arrays',()=>{
    for(const rectangles of [
      [box,box], [box,{x0:19,y0:24,x1:23,y1:26}], [box,{x0:1,y0:1,x1:101,y1:3}],
      [box,{x0:2,y0:3,x1:2,y1:9}], [box,{x0:0,y0:0,x1:4,y1:2.5}], [],
      Array.from({length:129},()=>box), new Array<WindowOcrLineRect>(1),
    ]){
      expect(pickOcrGuidePoint(available(rectangles),{x:10,y:20},100,80)).toBeNull();
    }
  });
  it('refuses sparse slots and accessor-substituted boxes without invoking their getters',()=>{
    let reads=0;
    const sparse=new Array<WindowOcrLineRect>(2);sparse[1]=box;
    const accessor=[box];
    Object.defineProperty(accessor,'0',{enumerable:true,get:()=>{reads++;return box;}});
    const getterRect={...box};
    Object.defineProperty(getterRect,'x0',{enumerable:true,get:()=>{reads++;return box.x0;}});
    for(const rectangles of [sparse,accessor,[getterRect]]){
      expect(pickOcrGuidePoint(available(rectangles),{x:10,y:20},100,80)).toBeNull();
    }
    expect(reads).toBe(0);
  });
});
