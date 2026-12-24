import { expect,it } from 'vitest';
import { actionForKey,isVoiceDictationShortcut,parseBindings } from '../../src/lib/appShortcuts';
const event={key:'n',code:'KeyN',ctrlKey:true,metaKey:false,shiftKey:false,altKey:false,repeat:false,isComposing:false,defaultPrevented:false};
it('dispatches a single known shortcut while respecting modifiers, composition, consumed keys and repeat',()=>{
  const b=parseBindings(''); expect(actionForKey(event,b)).toBe('new-session');
  for (const override of [{repeat:true},{isComposing:true},{defaultPrevented:true},{shiftKey:true},{altKey:true},{metaKey:true},{ctrlKey:false}]) expect(actionForKey({...event,...override},b)).toBe(null);
  expect(actionForKey({...event,ctrlKey:false,metaKey:true},b)).toBe('new-session');
});
it('deduplicates stored slots, rejects unknown data and preserves all baseline shortcuts',()=>{
  const b=parseBindings('{"command-palette":"2","new-session":"2","settings":"oops"}');
  expect(b['command-palette']).toBe('2'); expect(b['new-session']).toBe('default'); expect(b.settings).toBe('default');
  expect(actionForKey({...event,ctrlKey:false,altKey:true,shiftKey:true,code:'Digit2'},b)).toBe('command-palette');
  expect(actionForKey({...event,key:'k'},b)).toBe(null);
  expect(parseBindings('bad')).toEqual(parseBindings('x'.repeat(1100)));
});

it('only accepts intentional unconsumed voice-control shortcut presses',()=>{
  const voice={...event,key:' ',code:'Space'};
  expect(isVoiceDictationShortcut(voice)).toBe(true);
  expect(isVoiceDictationShortcut({...voice,ctrlKey:false,metaKey:true})).toBe(true);
  for (const override of [{repeat:true},{isComposing:true},{defaultPrevented:true},{shiftKey:true},{altKey:true},{metaKey:true},{ctrlKey:false},{code:'KeyK'}]) {
    expect(isVoiceDictationShortcut({...voice,...override})).toBe(false);
  }
});
