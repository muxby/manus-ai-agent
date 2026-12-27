import {describe,expect,it} from 'vitest';
import type {TranscriptEvent} from '../../src/store/useTranscriptStore';
import {defaultUtilities} from '../../src/tools/utilityInput';
import {redactPrivateFileTaskEvent} from '../../src/agent-core/privateFileActivity';
import {redactNoteTaskEvent} from '../../src/tools/memoryNotes';
import {
  RECORDED_UTILITY_RESULT_LABELS,isRecordedUtilityResult,captureRecordedResult,ownsRecordedResult,visibleRecordedResult,
} from '../../src/components/agent/recordedUtilityResult';

const owner='recorded-utility-fixture';
const row=(changes:Partial<TranscriptEvent>={}):TranscriptEvent=>({
  id:'fixture-result',sessionId:owner,type:'tool_result',label:'Result: Utility.prettyJson',
  detail:'{\n  "marker": "<img src=fixture>"\n}',timestamp:1,success:true,...changes,
});

describe('read-only recorded utility result disclosure',()=>{
  it('matches only the exact current statically offered default utility labels',()=>{
    expect([...RECORDED_UTILITY_RESULT_LABELS].sort()).toEqual(defaultUtilities.map(tool=>'Result: '+tool.name).sort());
    expect(new Set(RECORDED_UTILITY_RESULT_LABELS).size).toBe(defaultUtilities.length);
    for(const label of RECORDED_UTILITY_RESULT_LABELS){
      const event=row({label});
      expect(isRecordedUtilityResult(owner,[event],event)).toBe(true);
    }
    for(const label of ['result: Utility.prettyJson','Result: Utility.prettyJson ','Result: Utility.generatePassword','Result: Workspace.readText','Result: Attachments.readText','Result: Memory.readNote','Result: Utility.unknown','Result: Utility.wordCount / Utility.prettyJson']){
      const event=row({label});
      expect(isRecordedUtilityResult(owner,[event],event)).toBe(false);
    }
  });

  it('refuses private flags and the actual withheld outputs even for a known utility after file/note work',()=>{
    for(const success of [false,true]){
      const toolEvent={type:'tool_result' as const,toolName:'Utility.prettyJson',output:'SYNTHETIC_PRIVATE_VALUE',success,durationMs:1};
      const file=redactPrivateFileTaskEvent(toolEvent);
      const note=redactNoteTaskEvent(toolEvent);
      expect(file.type).toBe('tool_result');expect(note.type).toBe('tool_result');
      if(file.type!=='tool_result'||note.type!=='tool_result')throw Error('Missing test fixture');
      for(const detail of [file.output,note.output]){
        const event=row({detail,success});
        expect(isRecordedUtilityResult(owner,[event],event)).toBe(false);
        expect(captureRecordedResult(owner,[event],event,'live')).toBeUndefined();
      }
    }
    for(const flags of [{privateFileTask:true},{privateNoteTask:true}] as const){
      const event=row(flags);
      expect(isRecordedUtilityResult(owner,[event],event)).toBe(false);
    }
  });

  it('does not open detached, duplicate, cross-session or ambiguous result metadata',()=>{
    const event=row(),replacement={...event};
    expect(isRecordedUtilityResult(null,[event],event)).toBe(false);
    expect(isRecordedUtilityResult('other',[event],event)).toBe(false);
    expect(isRecordedUtilityResult(owner,[replacement],event)).toBe(false);
    expect(isRecordedUtilityResult(owner,[event,replacement],event)).toBe(false);
    expect(isRecordedUtilityResult(owner,[event,event],event)).toBe(false);
    for(const invalid of [row({id:''}),row({success:undefined}),row({type:'tool_call'}),row({sessionId:'other'})]){
      expect(isRecordedUtilityResult(owner,[invalid],invalid)).toBe(false);
    }
  });

  it('keeps an exact recorded object and primitive text only while its owner, placement and visible frame survive',()=>{
    const event=row(),other=row({id:'other'});
    const selected=captureRecordedResult(owner,[event,other],event,'live')!;
    expect(selected.record).toBe(event);
    expect(selected.detail).toBe(event.detail);
    expect(visibleRecordedResult(selected,owner,[event,other],'live',[event])).toBe(selected);
    expect(visibleRecordedResult(selected,owner,[other,event],'live',[event])).toBe(selected);
    expect(visibleRecordedResult(selected,owner,[event,other],'live',[other])).toBeUndefined();
    expect(visibleRecordedResult(selected,owner,[event,other],'replay',[event])).toBeUndefined();
    expect(visibleRecordedResult(selected,'other',[event,other],'live',[event])).toBeUndefined();
    expect(ownsRecordedResult(selected,owner,[{...event},other])).toBe(false);
    expect(ownsRecordedResult(selected,owner,[event,other,{...event}])).toBe(false);
    expect(ownsRecordedResult(selected,null,[event,other])).toBe(false);
    event.detail='A different value on the same object.';
    expect(ownsRecordedResult(selected,owner,[event,other])).toBe(false);
  });

  it('can explicitly inspect an exact empty/failure result without manufacturing output',()=>{
    const event=row({detail:'',success:false});
    const selected=captureRecordedResult(owner,[event],event,'replay')!;
    expect(selected.detail).toBe('');
    expect(selected.success).toBe(false);
    expect(visibleRecordedResult(selected,owner,[event],'replay',[event])).toBe(selected);
  });
});
