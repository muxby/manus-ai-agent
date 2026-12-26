import {describe,expect,it} from 'vitest';
import {TASK_QUEUE_PAGE_SIZE,taskQueuePage} from '../../src/components/agent/taskQueuePage';

const rows=(length:number)=>Object.freeze(Array.from({length},(_,index)=>Object.freeze({id:'task-'+index})));

describe('bounded queue presentation only',()=>{
  it('keeps original order and exact row identities in visible five-row slices',()=>{
    const tasks=rows(12);
    expect(TASK_QUEUE_PAGE_SIZE).toBe(5);
    const pages=[0,1,2].map(index=>taskQueuePage(tasks,index));
    expect(pages.map(({page,lastPage,total,start,end})=>({page,lastPage,total,start,end}))).toEqual([
      {page:0,lastPage:2,total:12,start:1,end:5},
      {page:1,lastPage:2,total:12,start:6,end:10},
      {page:2,lastPage:2,total:12,start:11,end:12},
    ]);
    expect(pages.flatMap(page=>page.rows).every((task,index)=>task===tasks[index])).toBe(true);
    expect(pages.every(page=>page.rows.length<=5)).toBe(true);
  });

  it('clamps a retired page when finished history is removed, including empty lists',()=>{
    const tasks=rows(12);
    expect(taskQueuePage(tasks,2).page).toBe(2);
    const remaining=tasks.slice(0,6);
    expect(taskQueuePage(remaining,2)).toEqual({page:1,lastPage:1,total:6,start:6,end:6,rows:[remaining[5]]});
    expect(taskQueuePage(remaining.slice(0,2),1)).toEqual({
      page:0,lastPage:0,total:2,start:1,end:2,rows:[remaining[0],remaining[1]],
    });
    expect(taskQueuePage([],99)).toEqual({page:0,lastPage:0,total:0,start:0,end:0,rows:[]});
  });

  it('stays bounded and reaches every row even for a legacy over-limit queue',()=>{
    const tasks=rows(107);
    const last=taskQueuePage(tasks,9999);
    expect(last).toEqual({page:21,lastPage:21,total:107,start:106,end:107,rows:tasks.slice(105)});
    const visited=Array.from({length:last.lastPage+1},(_,page)=>taskQueuePage(tasks,page).rows).flat();
    expect(visited).toEqual(tasks);
  });

  it.each([-1,0.5,NaN,Infinity,-Infinity,Number.MAX_SAFE_INTEGER+1])('refuses invalid page index %s without losing rows',requested=>{
    const tasks=rows(9);
    expect(taskQueuePage(tasks,requested)).toEqual({
      page:0,lastPage:1,total:9,start:1,end:5,rows:tasks.slice(0,5),
    });
  });
});
