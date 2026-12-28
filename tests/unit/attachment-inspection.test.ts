import {describe,expect,it} from 'vitest';
import {ordinaryAttachmentInspectionLiteral,ordinaryAttachmentInspectionMetadata,mergeAttachmentSelection} from '../../src/tools/attachments';

const buffer=(text:string):ArrayBuffer=>new TextEncoder().encode(text).buffer as ArrayBuffer;
describe('manual ordinary attachment inspection is a bounded literal only',()=>{
  it('shares ordinary selection rules without accepting HTML or unsupported formats',()=>{
    const ordinary=new File(['hello'],'notes.txt',{type:'text/plain'});
    expect(ordinaryAttachmentInspectionMetadata(ordinary)).toEqual({name:'notes.txt',size:5,type:'text/plain'});
    expect(ordinaryAttachmentInspectionMetadata(new File([],'empty.txt'))).toMatchObject({name:'empty.txt',size:0});
    const code=new File(['let x=1;'],'example.ts');
    expect(ordinaryAttachmentInspectionMetadata(code)).toMatchObject({name:'example.ts'});
    const unsupported=[new File(['<p>x</p>'],'body.html',{type:'text/html'}),new File(['x'],'document.pdf'),
      new File(['x'],'.hidden.txt'),new File(['x'.repeat(4097)],'large.txt')];
    expect(unsupported.map(ordinaryAttachmentInspectionMetadata)).toEqual([undefined,undefined,undefined,undefined]);
    // The separate HTML path remains an eligible attachment, not a local ordinary preview.
    expect(mergeAttachmentSelection([],unsupported).files).toEqual([unsupported[0]]);
  });
  it('shows complete escaped line endings, quotes, markup, controls and legitimate Unicode, without interpretation',()=>{
    const text='  <b>literal</b>\r\n\t"welcome" \\ snowman ☃\u202e\u0085\u2028\r\n';
    const literal=ordinaryAttachmentInspectionLiteral(buffer(text));
    expect(literal).toBe('"  <b>literal</b>\\r\\n\\t\\"welcome\\" \\\\ snowman ☃\\u202e\\u0085\\u2028\\r\\n"');
    expect(JSON.parse(literal)).toBe(text);
    expect(ordinaryAttachmentInspectionLiteral(buffer(''))).toBe('""');
    expect(ordinaryAttachmentInspectionLiteral(buffer('\ufeffstart'))).toBe('"start"');
    expect(JSON.parse(ordinaryAttachmentInspectionLiteral(buffer('a'.repeat(4096))))).toBe('a'.repeat(4096));
  });
  it('refuses invalid UTF-8, ordinary disallowed controls and oversize without partial output',()=>{
    expect(()=>ordinaryAttachmentInspectionLiteral(new Uint8Array([0xc3,0x28]).buffer)).toThrow('Only UTF-8 text attachments are supported.');
    for(const text of ['part\0tail','part\u000btail','part\u007ftail']){
      expect(()=>ordinaryAttachmentInspectionLiteral(buffer(text))).toThrow('This attachment is not plain UTF-8 text.');
    }
    expect(()=>ordinaryAttachmentInspectionLiteral(buffer('x'.repeat(4097)))).toThrow('Attachment exceeds 4 KiB.');
  });
});
