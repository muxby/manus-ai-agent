import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it,vi} from 'vitest';
import {TaskQueueRetryControls} from '../../src/components/agent/TaskQueuePanel';
import type {TaskQueueItem,TaskQueueStatus} from '../../src/store/useTaskQueueStore';

const task=(status:TaskQueueStatus,selection:Partial<TaskQueueItem>={}):TaskQueueItem=>({
  id:'synthetic-task',sessionId:'synthetic-session',title:'Synthetic objective',
  payload:'Read this objective.',status,createdAt:1,updatedAt:1,attempts:1,...selection,
});
function display(task:TaskQueueItem,runnerEnabled=false,available=true) {
  const onCapture=vi.fn(),onRetry=vi.fn();
  const html=renderToStaticMarkup(<TaskQueueRetryControls task={task} runnerEnabled={runnerEnabled} available={available} onCapture={onCapture} onRetry={onRetry}/>);
  expect(onCapture).not.toHaveBeenCalled();
  expect(onRetry).not.toHaveBeenCalled();
  return html;
}
describe('truthful retry controls for private selections',()=>{
  it.each(['paused','failed','cancelled'] as const)('shows fresh memory-note guidance instead of a dead %s retry',status=>{
    for(const selection of [{requiresLocalNote:true},{requiresLocalNote:true,attachmentCount:1}]){
      const html=display(task(status,selection));
      expect(html).toContain('Select note again');
      expect(html).toContain('Previous note access is not reused.');
      expect(html).not.toContain('<button');
      expect(html).not.toContain('Attach again');
    }
  });
  it.each(['paused','failed','cancelled'] as const)('preserves the existing file reselection guidance for %s',status=>{
    const html=display(task(status,{attachmentCount:1}));
    expect(html).toContain('Attach again');
    expect(html).not.toContain('Select note again');
    expect(html).not.toContain('<button');
  });
  it.each(['paused','failed','cancelled'] as const)('preserves ordinary %s replay',status=>{
    const html=display(task(status));
    expect(html).toContain('<button');
    expect(html).toContain(status==='paused'?'Resume task':'Mark ready to rerun');
    expect(html).not.toContain('Select note again');
    expect(html).not.toContain('Attach again');
    expect(html).toContain(status==='paused'?'Queue resume':'Queue rerun');
    expect(display(task(status),true)).toContain(status==='paused'?'Resume · Auto':'Rerun · Auto');
    const unavailable=display(task(status),false,false);
    expect(unavailable).toContain('Retry unavailable');expect(unavailable).not.toContain('<button');
  });
  it.each(['queued','running','completed'] as const)('does not add retry controls to %s tasks',status=>{
    expect(display(task(status))).toBe('');
    expect(display(task(status,{requiresLocalNote:true}))).toBe('');
  });
});
