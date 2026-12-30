import type {ToolResult} from './types';
/** Private ledger instance per actual runtime. A copied output, copied wrapper,
 * or result minted by a different instance is not an execution receipt. */
export function createSelectedResultLedger<R extends object>(){
  type Output=Readonly<{answer:string}>;
  const entries=new WeakMap<ToolResult,Readonly<{run:R;output:Output}>>();
  function mint(run:R,answer:string):ToolResult{
    const output=Object.freeze({answer}),result=Object.freeze({success:true,output,duration_ms:0});
    entries.set(result,Object.freeze({run,output}));return result;
  }
  function read(result:ToolResult,run:R):Output|undefined{
    const entry=entries.get(result);
    // Identity first: never inspect arbitrary wrapper properties or accessors.
    if(!entry||entry.run!==run)return;
    return result.success===true&&result.output===entry.output?entry.output:undefined;
  }
  return Object.freeze({mint,read});
}
