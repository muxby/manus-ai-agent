import { describe, expect, it } from 'vitest';
import { archiveMessagePages, ARCHIVE_PAGE_UNITS, literalArchiveText, MAX_TRANSCRIPT_ARCHIVE_BYTES,
  MAX_TRANSCRIPT_ARCHIVE_MESSAGES, parseTranscriptArchive, transcriptArchiveError } from '../../src/lib/transcriptArchive';
import { snapshotTranscript, transcriptText } from '../../src/lib/sessionTranscriptExport';

const enc=new TextEncoder();
const date='2026-12-24T08:00:00.000Z';
const user={role:'user',timestamp:date,content:'<script>window.archiveExecuted=true</script>'};
const assistant={role:'assistant',timestamp:null,content:'Saved answer'};
const fixture=()=>({format:'manus-chat-transcript-v1',session:{id:'original-private-id',title:'Archive title',status:'completed',timestamp:date},messages:[user,assistant]});
const open=(value:unknown)=>parseTranscriptArchive(enc.encode(JSON.stringify(value)));

describe('bounded, inert, read-only transcript archives',()=>{
  it('reads the current exact exporter without restoring an ID or hidden state',()=>{
    const data=snapshotTranscript({id:'original-private-id',title:'Archive',status:'completed',timestamp:Date.parse(date)},[
      {id:'msg-one',role:'user',content:'password = synthetic-only-value',timestamp:Date.parse(date)},
      {id:'msg-two',role:'assistant',content:'Readable <img src="fake">',timestamp:Date.parse(date)+1},
      {id:'msg-system',role:'system',content:'Hidden synthetic data',timestamp:Date.parse(date)+2},
    ]);
    const result=parseTranscriptArchive(enc.encode(transcriptText(data,'json')));
    expect(result.title).toBe('Archive');
    expect(result.archivedStatus).toBe('completed');
    expect(result.messages.map(m=>m.role)).toEqual(['user','assistant']);
    expect(result.messages[0].content).toContain('[redacted]');
    expect(result.messages[0].content).not.toContain('synthetic-only-value');
    expect(result.messages[1].content).toBe('Readable <img src="fake">');
    expect(JSON.stringify(result)).not.toContain('original-private-id');
    expect(JSON.stringify(result)).not.toContain('msg-system');
    expect(Object.keys(result)).toEqual(['title','archivedStatus','timestamp','messages']);
    expect(open(fixture()).messages[0].content).toBe(user.content);
  });

  it('rejects unknown or executable schema fields instead of silently restoring them',()=>{
    const base=fixture();
    const malformed=[
      null,[],1,'text',{}, {...base,format:'manus-task-backup-v1'},
      {...base,task:{tool:'Shell.run'}}, {...base,events:[]},
      {...base,session:{...base.session,provider:'cloud'}},
      {...base,session:{...base.session,id:''}},
      {...base,session:{...base.session,status:'executing'}},
      {...base,session:{...base.session,title:1}},
      {...base,session:{...base.session,timestamp:'2026-02-31T00:00:00.000Z'}},
      {...base,session:{...base.session,timestamp:1}},
      {...base,messages:[{...user,role:'system'}]},
      {...base,messages:[{...user,role:'tool'}]},
      {...base,messages:[{...user,toolCalls:[]}]},
      {...base,messages:[{...user,context:'private'}]},
      {...base,messages:[{...user,content:['x']}]},
      {...base,messages:[{...user,timestamp:'2026-02-30T00:00:00.000Z'}]},
      {...base,messages:[{...user,content:'broken surrogate \uD800'}]},
      {...base,messages:[{...user,source:'unknown'}]},
      {...base,messages:[{...user,source:'verified-note-lookup',content:'0123'}]},
      {...base,messages:[{...assistant,source:'verified-note-lookup',content:'123\r'}]},
      {...base,messages:[{...assistant,source:'verified-note-lookup',content:'123\n'}]},
      {...base,messages:[{...assistant,source:'verified-note-lookup',content:'1'.repeat(33)}]},
      {...base,messages:[{...assistant,source:'verified-note-lookup',privateNoteTask:true,content:'123'}]},
    ];
    for(const value of malformed)expect(()=>open(value)).toThrow(/not a supported Manus JSON transcript/);
    expect(()=>parseTranscriptArchive(enc.encode('{not JSON'))).toThrow(/not a supported/);
    expect(()=>parseTranscriptArchive(new Uint8Array([0xc3,0x28]))).toThrow(/not a supported/);
    expect(open({...base,messages:[{...assistant,source:'verified-note-lookup',content:'000123'}]}).messages).toEqual([{...assistant,source:'verified-note-lookup',content:'000123'}]);
    expect(open({...base,messages:[]}).messages).toEqual([]);
  });

  it('enforces byte and message bounds before view construction',()=>{
    expect(()=>parseTranscriptArchive(new Uint8Array())).toThrow(/up to 2 MiB/);
    expect(()=>parseTranscriptArchive(new Uint8Array(MAX_TRANSCRIPT_ARCHIVE_BYTES+1))).toThrow(/up to 2 MiB/);
    expect(()=>open({...fixture(),messages:Array(MAX_TRANSCRIPT_ARCHIVE_MESSAGES+1).fill(user)})).toThrow(/not a supported/);
    expect(open({...fixture(),messages:Array(MAX_TRANSCRIPT_ARCHIVE_MESSAGES).fill(user)}).messages).toHaveLength(MAX_TRANSCRIPT_ARCHIVE_MESSAGES);
    expect(()=>open({...fixture(),session:{...fixture().session,title:'x'.repeat(4097)}})).toThrow(/not a supported/);
    expect(()=>open({...fixture(),session:{...fixture().session,id:'x'.repeat(1025)}})).toThrow(/not a supported/);
    expect(transcriptArchiveError(new Error('hidden filesystem data'))).not.toContain('hidden filesystem data');
  });

  it('keeps all literal content and Unicode across pages; shows directional and invisible controls',()=>{
    const value='a'.repeat(ARCHIVE_PAGE_UNITS-1)+'😀'+'ب'.repeat(ARCHIVE_PAGE_UNITS*2)+'끝';
    const pages=archiveMessagePages(value);
    expect(pages.join('')).toBe(value);
    expect(pages.every(page=>page.length<=ARCHIVE_PAGE_UNITS)).toBe(true);
    expect(pages[0].length).toBe(ARCHIVE_PAGE_UNITS-1);
    expect(pages[1].startsWith('😀')).toBe(true);
    expect(archiveMessagePages('')).toEqual(['']);
    expect(literalArchiveText('السلام عليكم\n\t<img src=x>😀')).toBe('السلام عليكم\n\t<img src=x>😀');
    expect(literalArchiveText('a\u202Eb\u0000c\ufeffd')).toBe('a⟦U+202E⟧b⟦U+0000⟧c⟦U+FEFF⟧d');
  });
});
