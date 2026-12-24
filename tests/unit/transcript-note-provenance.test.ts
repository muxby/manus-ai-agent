import { describe, expect, it } from 'vitest';
import { snapshotTranscript, transcriptText, type ExportFormat } from '../../src/lib/sessionTranscriptExport';
import { boundedExportText } from '../../src/lib/saveTranscript';
import type { TranscriptMessage } from '../../src/store/useTranscriptStore';

const session = {id:'chosen', title:'Chosen session', status:'completed' as const, timestamp:3, tags:[]};
const answerLabel = 'Verified local note lookup (not model-generated)';
const formats: ExportFormat[] = ['json','markdown','html','csv','pdf'];
const visibleAnswer: TranscriptMessage = {
  id:'PRIVATE_MESSAGE_ID', role:'assistant', source:'verified-note-lookup', timestamp:2,
  content:'001234', privateNoteTask: true, taskId:'PRIVATE_TASK_ID',
};
const rawNoteFixture = {
  ...visibleAnswer,
  noteTitle:'PRIVATE_NOTE_TITLE', noteId:'PRIVATE_NOTE_ID', noteReference:'OPAQUE_CAPABILITY',
  noteText:'UNEXPORTED_NOTE_TEXT', recipient:'HIDDEN_RECIPIENT', rawToolInput:'HIDDEN_TOOL_INPUT',
};
const user:TranscriptMessage = {id:'u',role:'user',content:'Look up a literal field locally.',timestamp:1,source:'composer',privateNoteTask:true};
const ordinary:TranscriptMessage = {id:'a',role:'assistant',content:'5678',timestamp:3,source:'agent'};

describe('verified local note provenance in bounded transcript exports', () => {
  it('exports only the visible recorded result and its closed source marker, never note fields', () => {
    const data=snapshotTranscript(session,[ordinary,rawNoteFixture,user]);
    expect(data.messages).toEqual([
      {role:'user',timestamp:'1970-01-01T00:00:00.001Z',content:user.content},
      {role:'assistant',timestamp:'1970-01-01T00:00:00.002Z',content:'001234',source:'verified-note-lookup'},
      {role:'assistant',timestamp:'1970-01-01T00:00:00.003Z',content:'5678'},
    ]);
    for(const format of formats){
      const text=boundedExportText(data,format);
      expect(text).toBe(transcriptText(data,format));
      expect(text).toContain('001234');
      expect(text).not.toMatch(/PRIVATE_(?:MESSAGE|TASK|NOTE)|OPAQUE_CAPABILITY|UNEXPORTED_NOTE_TEXT|HIDDEN_RECIPIENT|HIDDEN_TOOL_INPUT|privateNoteTask/);
      if(format==='json') expect(text).toContain('"source": "verified-note-lookup"');
      else expect(text.split(answerLabel)).toHaveLength(2);
    }
  });

  it.each([
    {role:'user' as const},
    {source:'agent' as const},
    {privateNoteTask:undefined},
    {privateNoteTask:false},
    {content:''},
    {content:'123\n'},
    {content:' 12'},
    {content:'123.4'},
    {content:'1,234'},
    {content:'١٢٣'},
    {content:'9'.repeat(33)},
    {content:'verified note lookup: 123'},
  ])('never applies a source label to a malformed or ordinary record: %j', override=>{
    const message={...visibleAnswer,...override} as TranscriptMessage;
    const data=snapshotTranscript(session,[message]);
    expect(data.messages[0]).not.toHaveProperty('source');
    for(const format of formats) expect(transcriptText(data,format)).not.toContain(answerLabel);
    expect(transcriptText(data,'json')).not.toContain('"source"');
  });

  it('retains ordinary CSV schema and uses an explicit provenance column only for actual lookup rows',()=>{
    const old=transcriptText(snapshotTranscript(session,[ordinary,user]),'csv');
    expect(old.split('\r\n')[0]).toBe('"session_id","session_title","role","timestamp","message"');
    const withSource=transcriptText(snapshotTranscript(session,[ordinary,rawNoteFixture,user]),'csv').split('\r\n');
    expect(withSource[0]).toBe('"session_id","session_title","role","timestamp","message","source"');
    expect(withSource[1]).toContain('"user"');
    expect(withSource[1].endsWith(',""')).toBe(true);
    expect(withSource[2]).toContain('"assistant","1970-01-01T00:00:00.002Z","001234","'+answerLabel+'"');
    expect(withSource[3].endsWith(',""')).toBe(true);
  });

  it('larger text exports preserve the final exact provenance and reject an oversize PDF without partial output',()=>{
    const data=snapshotTranscript(session,[{...user,content:'🌳'.repeat(35_000)},visibleAnswer]);
    const json=JSON.parse(boundedExportText(data,'json'));
    expect(json.messages[0].content).toBe('🌳'.repeat(35_000));
    expect(json.messages[1]).toEqual({role:'assistant',timestamp:'1970-01-01T00:00:00.002Z',content:'001234',source:'verified-note-lookup'});
    expect(()=>boundedExportText(data,'pdf')).toThrow('128 KiB');
  });
});
