import type {ToolResult} from '../types';

export type PresetValue=Readonly<{kind:'text';text:string}|{kind:'word-count';words:number}>;

/** Each instance is a separate capability domain. The runtime singleton is
 * module-private; constructing another ledger cannot mint for that runtime.
 * No payload/credential reaches storage, and no object property is read from
 * a counterfeited result before its exact WeakMap identity is established. */
export function createPresetResultLedger<Run extends object>(){
  const messages=Object.freeze({
    plan:'Permission not granted for this preset. No workflow step ran.',
    step:'The approved text preset stopped without a final result. Permission was not granted for a workflow step; earlier approved steps may have completed.',
  });
  const denials=new WeakMap<ToolResult,Readonly<{run:Run;kind:keyof typeof messages}>>();
  const deny=(run:Run,kind:keyof typeof messages):ToolResult=>{
    const failed:ToolResult=Object.freeze({success:false,output:null,error:messages[kind],duration_ms:0});
    denials.set(failed,Object.freeze({run,kind}));return failed;
  };
  const denial=(result:ToolResult,run:Run):string|undefined=>{
    const receipt=denials.get(result);return receipt&&receipt.run===run?messages[receipt.kind]:undefined;
  };
  const receipts=new WeakMap<ToolResult,Readonly<{run:Run;value:PresetValue}>>();
  const mint=(run:Run,source:PresetValue):ToolResult=>{
    const value:PresetValue=source.kind==='text'?Object.freeze({kind:'text',text:source.text}):
      Object.freeze({kind:'word-count',words:source.words});
    const result:ToolResult=Object.freeze({success:true,output:value,duration_ms:0});
    receipts.set(result,Object.freeze({run,value}));return result;
  };
  const read=(result:ToolResult,run:Run):PresetValue|undefined=>{
    const receipt=receipts.get(result);
    return receipt&&receipt.run===run&&receipt.value===result.output?receipt.value:undefined;
  };
  return Object.freeze({mint,read,deny,denial});
}
