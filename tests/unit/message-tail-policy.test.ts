import {describe,expect,it} from 'vitest';
import {measureFeedScroll,followAfterScroll,distanceFromFeedTail,type FeedScrollStamp} from '../../src/components/MessageFeed/messageTailPolicy';

const at=(top:number,content=1000,height=300,width=800,virtualSize=content):FeedScrollStamp=>({top,content,height,width,virtualSize});
describe('ordinary measured conversation tail intent',()=>{
  it('preserves initial following and passive row/viewport measurement',()=>{
    expect(followAfterScroll(true,undefined,at(0),'none')).toBe(true);
    expect(followAfterScroll(true,at(700),at(700,1300),'none')).toBe(true);
    expect(followAfterScroll(true,at(700),at(650,1300),'none')).toBe(true);
    expect(followAfterScroll(true,at(700),at(700,1000,180),'none')).toBe(true);
    expect(followAfterScroll(true,at(700),at(690,1000,300,700),'none')).toBe(true);
    expect(followAfterScroll(true,at(700),at(650,1000,300,800,1200),'none')).toBe(true);
  });
  it('retires real earlier reading before pending tail movement',()=>{
    expect(followAfterScroll(true,at(700),at(699),'away')).toBe(false);
    expect(followAfterScroll(true,at(700),at(350),'none')).toBe(false);
    expect(followAfterScroll(true,at(700),at(650,1300),'reader')).toBe(false);
    expect(followAfterScroll(true,at(700),at(699.5),'none')).toBe(true);
  });
  it('never re-arms earlier reading on passive growth, shrink or resize',()=>{
    expect(followAfterScroll(false,at(0),at(0,300),'none')).toBe(false);
    expect(followAfterScroll(false,at(100),at(100,400),'none')).toBe(false);
    expect(followAfterScroll(false,at(100),at(100,1000,850),'none')).toBe(false);
    expect(followAfterScroll(false,at(100),at(760,1100),'none')).toBe(false);
    expect(followAfterScroll(false,at(100),at(650,1000,300,800,1200),'none')).toBe(false);
  });
  it('resumes only explicit toward-tail or actual stable measured downward during reader navigation',()=>{
    expect(followAfterScroll(false,at(100),at(650),'none')).toBe(false);
    expect(followAfterScroll(false,at(100),at(650),'reader')).toBe(true);
    expect(followAfterScroll(false,at(100),at(400),'toward')).toBe(false);
    expect(followAfterScroll(false,at(700),at(700),'toward')).toBe(true);
    expect(followAfterScroll(false,at(100),at(950,1300),'reader')).toBe(false);
    expect(followAfterScroll(false,at(100),at(650,1000,300,800,1100),'reader')).toBe(false);
    expect(followAfterScroll(false,at(100),at(600),'none')).toBe(false);
    expect(followAfterScroll(false,at(700),at(700),'none')).toBe(false);
  });
  it('refuses unusable geometry instead of moving a hidden viewport',()=>{
    expect(measureFeedScroll({scrollTop:700,scrollHeight:1000,clientHeight:300,clientWidth:800},1000)).toEqual(at(700));
    expect(measureFeedScroll({scrollTop:0,scrollHeight:1000,clientHeight:0,clientWidth:800},1000)).toBeUndefined();
    expect(measureFeedScroll({scrollTop:-1,scrollHeight:1000,clientHeight:300,clientWidth:800},1000)).toBeUndefined();
    expect(measureFeedScroll({scrollTop:900,scrollHeight:1000,clientHeight:300,clientWidth:800},1000)).toBeUndefined();
    expect(measureFeedScroll({scrollTop:NaN,scrollHeight:1000,clientHeight:300,clientWidth:800},1000)).toBeUndefined();
    expect(distanceFromFeedTail(at(700.5))).toBe(0);
  });
});
