import {describe,expect,it} from 'vitest';
import {inspectWorkflowFileInput,workflowFileInputProblem} from '../../src/components/workflows/workflowFileInputText';
const bytes=(text:string)=>new TextEncoder().encode(text).buffer as ArrayBuffer;
const inspect=(text:string,parallel=false)=>{const value=bytes(text);return inspectWorkflowFileInput(value,value.byteLength,parallel);};
describe('bounded workflow local file review',()=>{
  it('uses the exact existing ordinary UTF-8 decoder and never interprets literal text',()=>{
    const text='  line one\n\t雪 😀 <b>plain</b>  ';
    const result=inspect(text);
    expect(result).toEqual({ok:true,review:{text,literal:JSON.stringify(text)}});
    expect(inspect('\ufeffstart')).toEqual({ok:true,review:{text:'start',literal:'"start"'}});
  });
  it('refuses malformed UTF-8, size changes, CR and hidden controls rather than trimming or changing text',()=>{
    const malformed=new Uint8Array([0xc3,0x28]).buffer as ArrayBuffer;
    expect(inspectWorkflowFileInput(malformed,2,false)).toMatchObject({ok:false});
    expect(inspectWorkflowFileInput(bytes('hello'),3,false)).toMatchObject({ok:false});
    for(const text of ['','   \n\t','one\r\ntwo','one\rtwo','hide\u202etext','zero\u200bwidth','line\u2028separator','before\x00after'])
      expect(inspect(text)).toMatchObject({ok:false});
    expect(workflowFileInputProblem('one\rtwo',false)).toContain('CR or CRLF');
  });
  it('keeps the normal 4 KiB byte limit and the narrower actual parallel input cap',()=>{
    expect(inspect('x'.repeat(4096))).toMatchObject({ok:true});
    expect(inspect('x'.repeat(4097))).toMatchObject({ok:false});
    expect(inspect('x'.repeat(4095),true)).toMatchObject({ok:true});
    expect(inspect('x'.repeat(4096),true)).toMatchObject({ok:false,message:expect.stringContaining('4,095')});
  });
});
