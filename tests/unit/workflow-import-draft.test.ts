import { describe, expect, it } from 'vitest';
import { WorkflowImportDraft, type ImportFileRefusal } from '../../src/components/workflows/workflowImportDraft';

const original='\n{ "prior": "editable JSON" }\n';
const next='{"selected":"new file"}';
const fresh=()=>{const draft=new WorkflowImportDraft();draft.edit(original,true);return draft;};

describe('workflow import draft and exact selected-file lease',()=>{
  const reasons:ImportFileRefusal[]=['oversized','unreadable','cancelled'];
  it.each(reasons)('keeps the prior text and blocks every stale/current snapshot on %s refusal',reason=>{
    const draft=fresh(), before=draft.snapshot();
    const lease=draft.beginRead(), pending=draft.snapshot();
    expect(pending).toMatchObject({raw:original,phase:'reading'});
    expect(draft.canReplace(before)).toBe(false);
    expect(draft.canReplace(pending)).toBe(false);
    expect(draft.refuseRead(lease,reason)).toBe(true);
    const refused=draft.snapshot();
    expect(refused).toMatchObject({raw:original,phase:'refused',refusal:reason});
    expect(draft.canReplace(refused)).toBe(false);
    expect(draft.finishRead(lease,next)).toBe(false);
    expect(draft.cancelPending()).toBe(false);
    expect(draft.snapshot()).toBe(refused);
    expect(draft.keep()).toBe(true);
    expect(draft.snapshot()).toEqual({raw:original,phase:'idle'});
    expect(draft.canReplace(draft.snapshot())).toBe(true);
    expect(draft.canReplace(before)).toBe(false);
  });

  it('allows only a different valid edit to clear the refusal without explicit Keep',()=>{
    const draft=fresh(), lease=draft.beginRead();
    expect(draft.refuseRead(lease,'unreadable')).toBe(true);
    const refused=draft.snapshot();
    expect(draft.edit(original,true)).toBe(false);
    expect(draft.snapshot()).toBe(refused);
    expect(draft.edit('invalid edit',false)).toBe(true);
    expect(draft.snapshot()).toMatchObject({raw:'invalid edit',phase:'refused',refusal:'unreadable'});
    expect(draft.canReplace(draft.snapshot())).toBe(false);
    expect(draft.edit(next,true)).toBe(true);
    expect(draft.snapshot()).toEqual({raw:next,phase:'idle'});
    expect(draft.canReplace(draft.snapshot())).toBe(true);
  });

  it('retires pending reads on actual edits, including invalid edits; no late read can replace the typed text',()=>{
    for(const valid of [false,true]){
      const draft=fresh(),lease=draft.beginRead();
      const entered=valid?next:'partial typed JSON';
      expect(draft.edit(entered,valid)).toBe(true);
      expect(draft.readCurrent(lease)).toBe(false);
      expect(draft.finishRead(lease,'stale read')).toBe(false);
      expect(draft.refuseRead(lease,'unreadable')).toBe(false);
      expect(draft.snapshot().raw).toBe(entered);
      expect(draft.snapshot().phase).toBe(valid?'idle':'refused');
      expect(draft.canReplace(draft.snapshot())).toBe(valid);
      if(!valid)expect(draft.snapshot().refusal).toBe('cancelled');
    }
  });

  it('retires an older selection, tab cancellation and same-value ABA; only the exact current lease may publish',()=>{
    const draft=fresh(), initial=draft.snapshot(), first=draft.beginRead(), second=draft.beginRead();
    expect(draft.readCurrent(first)).toBe(false);
    expect(draft.finishRead(first,next)).toBe(false);
    expect(draft.refuseRead(first,'oversized')).toBe(false);
    expect(draft.cancelPending()).toBe(true);
    expect(draft.finishRead(second,next)).toBe(false);
    expect(draft.snapshot()).toMatchObject({raw:original,phase:'refused',refusal:'cancelled'});
    expect(draft.keep()).toBe(true);
    expect(draft.canReplace(initial)).toBe(false);
    const third=draft.beginRead();
    expect(draft.finishRead(third,next)).toBe(true);
    expect(draft.snapshot()).toEqual({raw:next,phase:'idle'});
    expect(draft.finishRead(third,original)).toBe(false);
    expect(draft.cancelPending()).toBe(false);
    expect(draft.snapshot().raw).toBe(next);
    expect(draft.canReplace(draft.snapshot())).toBe(true);
  });

  it('does not clear the current text on an empty picker event or claim that decoded JSON is valid',()=>{
    const draft=fresh(), before=draft.snapshot();
    expect(draft.cancelPending()).toBe(false);
    expect(draft.snapshot()).toBe(before);
    expect(draft.keep()).toBe(false);
    const lease=draft.beginRead();
    // The file's successful UTF-8 decode replaces just the editable buffer.
    // The existing strict graph decoder still determines whether Replace is valid.
    expect(draft.finishRead(lease,'not valid JSON')).toBe(true);
    expect(draft.snapshot()).toEqual({raw:'not valid JSON',phase:'idle'});
  });
});
