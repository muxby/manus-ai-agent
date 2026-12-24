import { describe,expect,it } from 'vitest';
import { filePermissionPreview } from '../../src/components/layout/filePermissionPreview';
import { newTextProposal, OUTPUT_MAX_BYTES } from '../../src/tools/workspace/output';

describe('accessible complete file consent preview (synthetic contents)',()=>{
  it('retains original LF-only text, whitespace, tabs, Unicode, trailing line feed and full length',()=>{
    const content=' first line \n\tsecond line 🌱\n\n'+ 'z'.repeat(3900)+' \n';
    const proposal=newTextProposal({name:'fixture.txt',text:content});expect(proposal?.text).toBe(content);
    const result=filePermissionPreview(content);
    expect(result).toEqual({format:'text',value:content,rows:8});
    expect(result.value.endsWith(' \n')).toBe(true);
  });
  it.each(['a\r\nb\r\n', 'a\rb\r', 'a\r\nb\rc\n\t"\\end\n', '\r'])('displays reversible exact JSON notation if a textarea would normalize %j',content=>{
    expect(newTextProposal({name:'fixture.txt',text:content})?.text).toBe(content);
    const result=filePermissionPreview(content);
    expect(result.format).toBe('json-string'); expect(result.value).toBe(JSON.stringify(content));
    expect(result.value).not.toContain('\r'); expect(JSON.parse(result.value)).toBe(content);
  });
  it('keeps empty text value empty; a literal empty-file message is not substituted into the value',()=>{
    expect(newTextProposal({name:'fixture.txt',text:''})?.text).toBe('');
    expect(filePermissionPreview('')).toEqual({format:'empty',value:'',rows:2});
    expect(filePermissionPreview('[empty text file]')).toMatchObject({format:'text',value:'[empty text file]'});
  });
  it('does not change the proposal byte limit or truncate its accessible presentation',()=>{
    expect(OUTPUT_MAX_BYTES).toBe(4096);
    const maximum='x'.repeat(OUTPUT_MAX_BYTES);
    expect(newTextProposal({name:'fixture.txt',text:maximum})?.text).toBe(maximum);
    expect(filePermissionPreview(maximum).value).toBe(maximum);
    const cr='\r'.repeat(OUTPUT_MAX_BYTES);
    expect(newTextProposal({name:'fixture.txt',text:cr})?.text).toBe(cr);
    expect(JSON.parse(filePermissionPreview(cr).value)).toBe(cr);
    expect(newTextProposal({name:'fixture.txt',text:maximum+'z'})).toBeUndefined();
  });
});
