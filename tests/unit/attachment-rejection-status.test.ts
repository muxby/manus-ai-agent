import {describe,expect,it,vi} from 'vitest';
import {attachmentSelectionNotice,mergeAttachmentSelection,summarizeAttachmentSelection} from '../../src/tools/attachments';

// The independently copied pre-change metadata and merge behavior is the
// comparison oracle; no product eligibility functions or reason labels used.
const oldExtensions=new Set('.txt,.md,.markdown,.csv,.json,.yaml,.yml,.log,.ts,.tsx,.js,.jsx,.rs,.py,.sql,.html,.htm'.split(','));
function oldEligible(file:File):boolean {
  return typeof File!=='undefined'&&file instanceof File&&!file.webkitRelativePath
    &&/^[\p{L}\p{N}_-][\p{L}\p{N}_ .()-]{0,119}$/u.test(file.name)
    &&!/^(?:credentials?|secrets?|id_(?:rsa|dsa|ecdsa|ed25519))(?:\.|$)/i.test(file.name)
    &&oldExtensions.has(file.name.slice(file.name.lastIndexOf('.')).toLowerCase())
    &&(!/\.(?:html|htm)$/i.test(file.name)||file.type==='text/html')&&file.size<=4096;
}
function oldMerge(current:readonly File[],selection:readonly File[]){
  const files=new Map(current.map(file=>[file.name.toLowerCase(),file]));
  let refused=0;
  for(const file of selection){
    if(!oldEligible(file)||(files.size>=4&&!files.has(file.name.toLowerCase()))){refused++;continue;}
    files.set(file.name.toLowerCase(),file);
  }
  return {files:[...files.values()],refused};
}
const file=(name:string, type='text/plain',data:BlobPart='SYNTHETIC_NEVER_READ')=>new File([data],name,{type});
function parity(current:File[],selection:File[]){
  const old=oldMerge(current,selection);
  const summary=summarizeAttachmentSelection(current,selection);
  expect(mergeAttachmentSelection(current,selection)).toEqual(old); // unchanged result shape
  expect(summary.refused).toBe(old.refused);
  expect(summary.files).toHaveLength(old.files.length);
  summary.files.forEach((f,i)=>expect(f).toBe(old.files[i]));
  expect(Object.values(summary.reasons).reduce((a,b)=>a+b,0)).toBe(summary.refused);
  return summary;
}

describe('metadata-only attachment rejection status',()=>{
  it('preserves every supported extension, case variation, empty text and exact byte boundary',()=>{
    for(const extension of oldExtensions){
      for(const ext of [extension,extension.toUpperCase()]){
        const html=/\.htm(l)?$/i.test(ext);
        const f=file('Résumé (2)'+ext,html?'text/html':'text/plain');
        for(const candidate of [f,file('empty'+ext,f.type,''),file('boundary'+ext,f.type,'é'.repeat(2048))]){
          expect(parity([],[candidate]).files[0]).toBe(candidate);
        }
      }
    }
    const binary=file('not-yet-validated.txt','application/octet-stream',new Uint8Array([255,0]));
    expect(parity([],[binary]).files[0]).toBe(binary); // bytes remain unread until the approved read
  });
  it('uses the first existing refusal reason without opening files or exposing rejected names',()=>{
    const member=file('member.txt');Object.defineProperty(member,'webkitRelativePath',{value:'folder/member.txt'});
    const unsupported=new Blob(['synthetic']) as File;
    const hidden=file('.private.txt'),credential=file('credentials.pdf','application/pdf'),
      invalid=file('bad\nname.txt'),tooLong=file('x'.repeat(120)+'.txt'),
      unknown=file('private.pdf','application/pdf','x'.repeat(4097)),
      docx=file('private.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
      spreadsheet=file('private.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
      image=file('private.png','image/png'),
      badMime=file('private.html','text/plain','x'.repeat(4097)),
      missingMime=file('private.htm',''),big=file('big.txt','text/plain','x'.repeat(4097)),
      bigHtml=file('oversized.html','text/html','é'.repeat(2049)),
      accepted=file('kept.txt');
    const pick=[member,unsupported,hidden,credential,invalid,tooLong,unknown,docx,spreadsheet,image,badMime,missingMime,big,bigHtml,accepted];
    const spies=pick.flatMap(f=>[vi.spyOn(f,'arrayBuffer'),vi.spyOn(f,'text'),vi.spyOn(f,'stream'),vi.spyOn(f,'slice')]);
    const result=parity([],pick);
    expect(result.files).toEqual([accepted]);
    expect(result.reasons).toEqual({pickerItem:2,blockedName:4,unsupportedType:4,htmlMime:2,oversized:2,capacity:0});
    const notice=attachmentSelectionNotice(result);
    expect(notice).toContain('14 files were not attached.');
    expect(notice).toContain('Folder member or unsupported picker item: 2');
    expect(notice).toContain('Blocked or invalid filename: 4');
    expect(notice).toContain('Unsupported file type: 4');
    expect(notice).toContain('HTML MIME must be text/html: 2');
    expect(notice).toContain('Over 4 KiB: 2');
    expect(notice).not.toContain('Four-file selection limit:');
    for(const f of pick)if(f instanceof File)expect(notice).not.toContain(f.name);
    expect(notice).not.toContain('SYNTHETIC_NEVER_READ');
    expect(spies.every(spy=>spy.mock.calls.length===0)).toBe(true);
    vi.restoreAllMocks();
  });
  it('preserves capacity, accepted identities and order including case aliases at capacity',()=>{
    const first=file('first.txt'),second=file('second.txt'),third=file('third.txt'),fourth=file('fourth.txt');
    const replacement=file('FIRST.TXT'),last=file('FOURTH.TXT'),extra=file('extra.txt'),invalid=file('wrong.pdf','application/pdf');
    const current=[first,second,third,fourth];
    const summary=parity(current,[replacement,extra,invalid,last]);
    expect(summary.files).toEqual([replacement,second,third,last]);
    expect(summary.reasons).toEqual({pickerItem:0,blockedName:0,unsupportedType:1,htmlMime:0,oversized:0,capacity:1});
    expect(attachmentSelectionNotice(summary)).toContain('Four-file selection limit: 1');
    expect(attachmentSelectionNotice(parity(current,[replacement]))).toBe('');
    expect(attachmentSelectionNotice(parity([], [invalid]))).toMatch(/^1 file was not attached\./);
  });
});
