import {beforeEach,describe,expect,it,vi} from 'vitest';
const workers=vi.hoisted(()=>({run:vi.fn(),availability:vi.fn()}));
vi.mock('../../src/components/workflows/parallelTextWorkers',()=>({runParallelWorkers:workers.run,parallelWorkerAvailabilityProblem:workers.availability}));
import {executeSelectedDiamond} from '../../src/components/workflows/selectedDiamondRunner';
const diamond={source:'p',first:'a',second:'b',join:'j',firstKind:'NormalizeWhitespace' as const,secondKind:'TrimNonblankLines' as const};
const position={first:2,second:3,join:4},text=' a  b \n c ';
const timeout={status:'failed',message:'Timed out',retryReason:'worker-timeout'};
const success={status:'ok',first:'a b c',second:'a  b\nc'};
function setup(){const controller=new AbortController();return {controller,ctx:{signal:controller.signal,current:()=>true,
  record:vi.fn(async()=>{}),review:vi.fn(async()=>true),reviewRetry:vi.fn(async()=>true)}};}
beforeEach(()=>{vi.resetAllMocks();});
describe('one explicit bounded retry from a clean local worker checkpoint',()=>{
  it('reuses only the predecessor text, never earlier permissions or stale worker outputs',async()=>{
    const {ctx}=setup();workers.run.mockResolvedValueOnce(timeout).mockResolvedValueOnce(success);
    expect(await executeSelectedDiamond(diamond,text,position,ctx)).toEqual({status:'text',output:'a b c\na  b\nc'});
    expect(ctx.reviewRetry).toHaveBeenCalledOnce();expect(ctx.reviewRetry).toHaveBeenCalledWith({text,positions:position,diamond});
    expect(ctx.review.mock.calls.map(([step]:any[])=>step.position)).toEqual([2,3,2,3,4]);expect(workers.run).toHaveBeenCalledTimes(2);
    expect(ctx.record.mock.calls.filter((args:any[])=>args[1]==='end').map((args:any[])=>args[2])).toEqual([false,false,true,true,true]);
  });
  it('does not retry after denial, invalid outputs or unconfirmed cleanup',async()=>{
    for(const failed of [{status:'failed',message:'invalid'}, {...timeout,stopUnconfirmed:true},{...success,first:'wrong'}]){
      const {ctx}=setup();workers.run.mockResolvedValueOnce(failed);
      expect((await executeSelectedDiamond(diamond,text,position,ctx)).status).toBe('failed');expect(ctx.reviewRetry).not.toHaveBeenCalled();
    }
    const {ctx}=setup();ctx.review.mockResolvedValueOnce(false);
    expect((await executeSelectedDiamond(diamond,text,position,ctx)).status).toBe('failed');expect(ctx.reviewRetry).not.toHaveBeenCalled();
  });
  it('honors Stop during retry review and never grants a third attempt',async()=>{
    const a=setup();workers.run.mockResolvedValue(timeout);
    a.ctx.reviewRetry.mockImplementationOnce(async()=>{a.controller.abort();return true;});
    expect(await executeSelectedDiamond(diamond,text,position,a.ctx)).toEqual({status:'cancelled'});expect(workers.run).toHaveBeenCalledTimes(1);
    workers.run.mockClear();const b=setup();expect((await executeSelectedDiamond(diamond,text,position,b.ctx)).status).toBe('failed');
    expect(workers.run).toHaveBeenCalledTimes(2);expect(b.ctx.reviewRetry).toHaveBeenCalledOnce();
  });
});
