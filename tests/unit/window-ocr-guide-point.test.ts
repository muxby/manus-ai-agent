import {describe,expect,it} from 'vitest';
import {availableOcrGuidePoints,pickOcrGuidePoint} from '../../src/components/screen/windowOcrGuidePoint';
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

describe('keyboard choices use the same bounded local line geometry',()=>{
  it('retains source line numbers and exact pointer-equivalent centers, excluding every overlapping line',()=>{
    const first:WindowOcrLineRect={x0:1,y0:1,x1:5,y1:5};
    const touching:WindowOcrLineRect={x0:5,y0:1,x1:8,y1:2};
    const overlap:WindowOcrLineRect={x0:19,y0:24,x1:22,y1:28};
    const regions=available([first,box,overlap,touching]);
    const choices=availableOcrGuidePoints(regions,100,80);
    expect(choices).toEqual([
      {index:0,rect:first,point:{x:2,y:2}},
      {index:3,rect:touching,point:{x:6,y:1}},
    ]);
    expect(Object.isFrozen(choices)).toBe(true);
    for(const entry of choices??[]){
      expect(Object.isFrozen(entry)&&Object.isFrozen(entry.rect)&&Object.isFrozen(entry.point)).toBe(true);
      expect(pickOcrGuidePoint(regions,entry.point,100,80)).toEqual(entry);
    }
    expect(availableOcrGuidePoints(available([box,box]),100,80)).toEqual([]);
  });
  it('refuses incomplete, invalid, sparse, getter-backed and oversized geometry without invoking getters',()=>{
    let reads=0;
    const sparse=new Array<WindowOcrLineRect>(2);sparse[1]=box;
    const accessor=[box];
    Object.defineProperty(accessor,'0',{enumerable:true,get:()=>{reads++;return box;}});
    const getterRect={...box};
    Object.defineProperty(getterRect,'x0',{enumerable:true,get:()=>{reads++;return box.x0;}});
    for(const regions of [
      {...available(),status:'limited' as const},{...available(),status:'unavailable' as const},
      available([]),available(sparse),available(accessor),available([getterRect]),
      available([box,{x0:0,y0:0,x1:101,y1:2}]),available(Array.from({length:129},()=>box)),
    ]){
      expect(availableOcrGuidePoints(regions,100,80)).toBeNull();
    }
    expect(availableOcrGuidePoints(available(),101,80)).toBeNull();
    expect(availableOcrGuidePoints(available(),100,NaN)).toBeNull();
    expect(reads).toBe(0);
  });
});
