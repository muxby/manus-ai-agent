import {beforeEach,describe,expect,it,vi} from 'vitest';
const workers=vi.hoisted(()=>({run:vi.fn(),availability:vi.fn()}));
vi.mock('../../src/components/workflows/parallelTextWorkers',()=>({runParallelWorkerInputs:workers.run,parallelWorkerAvailabilityProblem:workers.availability}));
import {executeSelectedWorkerBatch} from '../../src/components/workflows/selectedTextWorkerBatch';
const batch={first:'a',second:'b',firstKind:'NormalizeWhitespace' as const,secondKind:'TrimNonblankLines' as const};
const position={first:2,second:3},inputs={first:' a  b \n c ',second:' a  b \n c '};
const timeout={status:'failed',message:'Timed out',retryReason:'worker-timeout'};
const success={status:'ok',first:'a b c',second:'a  b\nc'};
function setup(){const controller=new AbortController();return {controller,ctx:{signal:controller.signal,current:()=>true,
  record:vi.fn(async()=>{}),review:vi.fn(async()=>true),reviewRetry:vi.fn(async()=>true)}};}
beforeEach(()=>{vi.resetAllMocks();});
describe('one explicit bounded retry from a clean local worker checkpoint',()=>{
  it('reuses only the predecessor text, never earlier permissions or stale worker outputs',async()=>{
    const {ctx}=setup();workers.run.mockResolvedValueOnce(timeout).mockResolvedValueOnce(success);
    expect(await executeSelectedWorkerBatch(batch,inputs,position,ctx)).toEqual({status:'texts',first:'a b c',second:'a  b\nc'});
    expect(ctx.reviewRetry).toHaveBeenCalledOnce();expect(ctx.reviewRetry).toHaveBeenCalledWith({inputs,positions:position,batch});
    expect(ctx.review.mock.calls.map(([step]:any[])=>step.position)).toEqual([2,3,2,3]);expect(workers.run).toHaveBeenCalledTimes(2);
    expect(ctx.record.mock.calls.filter((args:any[])=>args[1]==='end').map((args:any[])=>args[2])).toEqual([false,false,true,true]);
  });
  it('does not retry after denial, invalid outputs or unconfirmed cleanup',async()=>{
    for(const failed of [{status:'failed',message:'invalid'}, {...timeout,stopUnconfirmed:true},{...success,first:'wrong'}]){
      const {ctx}=setup();workers.run.mockResolvedValueOnce(failed);
      expect((await executeSelectedWorkerBatch(batch,inputs,position,ctx)).status).toBe('failed');expect(ctx.reviewRetry).not.toHaveBeenCalled();
    }
    const {ctx}=setup();ctx.review.mockResolvedValueOnce(false);
    expect((await executeSelectedWorkerBatch(batch,inputs,position,ctx)).status).toBe('failed');expect(ctx.reviewRetry).not.toHaveBeenCalled();
  });
  it('honors Stop during retry review and never grants a third attempt',async()=>{
    const a=setup();workers.run.mockResolvedValue(timeout);
    a.ctx.reviewRetry.mockImplementationOnce(async()=>{a.controller.abort();return true;});
    expect(await executeSelectedWorkerBatch(batch,inputs,position,a.ctx)).toEqual({status:'cancelled'});expect(workers.run).toHaveBeenCalledTimes(1);
    workers.run.mockClear();const b=setup();expect((await executeSelectedWorkerBatch(batch,inputs,position,b.ctx)).status).toBe('failed');
    expect(workers.run).toHaveBeenCalledTimes(2);expect(b.ctx.reviewRetry).toHaveBeenCalledOnce();
  });
});
