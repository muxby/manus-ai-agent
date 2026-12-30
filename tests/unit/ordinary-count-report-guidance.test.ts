import {describe,it,expect} from 'vitest';
import {checkReport,reportMessages,utilityReport} from '../../src/agent-core/utilityReport';
import {scalarSchema} from '../../src/agent-core/scalarAnswer';
import {WordCountTool} from '../../src/tools/utilities';

const objective='Use Utility.wordCount to count words in this text: copper hummingbird flies over seven green hills';
describe('open versus explicitly closed count-report contract',()=>{
  it('ordinary count request preserves its open null continuation and exact canonical final; no coercion or prose extraction',()=>{
    const report=utilityReport(WordCountTool,7,objective)!;expect(report.closed).toBeUndefined();
    expect(scalarSchema(report.type,report.closed)).toEqual({anyOf:[{type:'integer'},{type:'null'}]});
    expect(reportMessages(report,objective)[0].content).toContain('Missing format instructions are not unfinished work');
    expect(checkReport(report,'null')).toEqual({kind:'continue'});
    for(const bad of ['7.0','seven','"7"','There are 7 words.','8','{"answer":7}'])expect(checkReport(report,bad)).toEqual({kind:'invalid'});
    expect(checkReport(report,'7')).toEqual({kind:'finish',answer:'7'});
  });
  it('when the user explicitly closes the single-observation contract, null is still invalid, not a continuation',()=>{
    const q=objective+'. Use exactly one action. Wait for the actual observation before the final answer.';
    const report=utilityReport(WordCountTool,7,q)!;
    expect(report.closed).toBe(true);expect(scalarSchema(report.type,report.closed)).toEqual({type:'integer'});
    expect(checkReport(report,'null')).toEqual({kind:'invalid'});
    expect(checkReport(report,'8')).toEqual({kind:'invalid'});
  });
});
