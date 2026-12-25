import { describe, expect, it, vi } from 'vitest';
import { boundWindowOcrText, readWindowOcrText, WINDOW_OCR_TEXT_LIMIT } from '../../src/components/screen/windowOcrText';
import { discardWindowSnapshot, isCurrentWindowWork } from '../../src/components/screen/discardWindowSnapshot';

describe('local OCR output limit is disclosed without increasing the text budget', () => {
  const limit = WINDOW_OCR_TEXT_LIMIT;
  it('trims short text and distinguishes exact-limit from shortened text', () => {
    expect(boundWindowOcrText('  local fixture  \n')).toEqual({text:'local fixture',truncated:false});
    expect(boundWindowOcrText(' \n ')).toEqual({text:'',truncated:false});
    const exact='x'.repeat(limit);
    expect(boundWindowOcrText(exact)).toEqual({text:exact,truncated:false});
    expect(boundWindowOcrText(exact+'y')).toEqual({text:exact,truncated:true});
    expect(boundWindowOcrText(exact+' '.repeat(200))).toEqual({text:exact,truncated:false});
  });
  it('never cuts a surrogate pair at the bound or widens the budget', () => {
    const exact='x'.repeat(limit-2)+'😀';
    expect(boundWindowOcrText(exact)).toEqual({text:exact,truncated:false});
    expect(boundWindowOcrText(exact+'next')).toEqual({text:exact,truncated:true});
    const beforePair='x'.repeat(limit-1);
    expect(boundWindowOcrText(beforePair+'😀next')).toEqual({text:beforePair,truncated:true});
    expect(boundWindowOcrText('😀'.repeat(limit))).toEqual({text:'😀'.repeat(limit/2),truncated:true});
  });
  it('validates only the exact structured worker result and never expands it', () => {
    for (const text of ['', 'local fixture', 'x'.repeat(limit), 'x'.repeat(limit-1)+'😀suffix']) {
      const bounded=boundWindowOcrText(text); expect(readWindowOcrText(bounded)).toEqual(bounded);
    }
    const getText=vi.fn(()=> 'unexpected');
    const accessor={get text(){ return getText(); }, truncated:false};
    for (const invalid of [null, [], '', {}, {text:'x'}, {text:'x',truncated:'false'}, {text:'',truncated:true},
      {text:'x'.repeat(limit+1),truncated:false}, {text:'x'.repeat(limit-1)+'\ud83d',truncated:true},
      {text:'x',truncated:false,extra:'unexpected'}, {text:'x',truncated:true}, accessor,
      Object.create({text:'x',truncated:false})]) expect(readWindowOcrText(invalid)).toBeNull();
    expect(getText).not.toHaveBeenCalled();
  });
  it('a deferred shortened result cannot disclose warning or text after discard and exact replacement', async () => {
    const previousFrame={canvas:{width:50,height:30}}; const old=new AbortController();
    const slots={request:{current:null as AbortController|null},extraction:{current:old as AbortController|null},
      frame:{current:previousFrame as typeof previousFrame|null},host:{current:{replaceChildren:vi.fn()}}};
    const display=vi.fn(); let complete!: (data:unknown)=>void;
    const promise=new Promise<unknown>(resolve=>{complete=resolve});
    const late=promise.then(value=>{const result=readWindowOcrText(value);if(result&&isCurrentWindowWork(slots.extraction,old)&&slots.frame.current===previousFrame)display(result)});
    discardWindowSnapshot(slots);
    const newJob=new AbortController(); const newFrame={canvas:{width:50,height:30}};
    slots.extraction.current=newJob; slots.frame.current=newFrame;
    complete(boundWindowOcrText('x'.repeat(limit+1)));await late;
    expect(display).not.toHaveBeenCalled();
    expect(previousFrame.canvas).toEqual({width:0,height:0});
    expect(isCurrentWindowWork(slots.extraction,newJob)).toBe(true);
    expect(newFrame.canvas).toEqual({width:50,height:30});
  });
});
