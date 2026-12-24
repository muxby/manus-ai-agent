import { describe,expect,it } from 'vitest';
import { accessPointDraft } from '../../src/components/settings/accessPointDraft';
const local='http://localhost:11434';
const cloud='https://api.openai.com/v1';
const canary='SYNTHETIC_PRIVATE_URL_CANARY';

describe('provider access-point draft ownership',()=>{
  it('retains a valid unconfirmed primary legacy loopback for explicit review, not the default',()=>{
    const old='http://127.0.0.1:12011/';
    const result=accessPointDraft('ollama',local,undefined,'ollama',old);
    expect(result).toMatchObject({kind:'legacy-confirm',value:'http://127.0.0.1:12011'});
    expect(result.notice).toContain('choose Save to bind it'); expect(result.notice).toContain('does not test connectivity');
    expect(accessPointDraft('ollama',local,undefined,'ollama',local)).toMatchObject({kind:'default',value:local});
    expect(accessPointDraft('ollama',local,undefined,'openai',old)).toMatchObject({kind:'default',value:local});
  });
  it('uses an explicit valid provider-scoped endpoint ahead of legacy selected metadata and other-provider changes',()=>{
    const bound='http://127.0.0.1:12012/';
    const source=accessPointDraft('ollama',local,bound,'ollama','http://127.0.0.1:12011');
    expect(source).toEqual({kind:'bound',value:'http://127.0.0.1:12012'});
    expect(accessPointDraft('ollama',local,bound,'openai','https://old.invalid')).toEqual(source);
    expect(accessPointDraft('openai',cloud,cloud+'/', 'openai','https://old.invalid')).toEqual({kind:'bound',value:cloud});
    expect(accessPointDraft('ollama',local,bound,'ollama',{legacy:canary})).toMatchObject({kind:'legacy-confirm',value:'http://127.0.0.1:12012'});
  });
  it('never displays raw invalid saved bound or legacy addresses (including embedded credentials)',()=>{
    const cloudBad='https://fixture:'+canary+'@api.openai.com/v1';
    const localBad='http://fixture:'+canary+'@localhost:11434';
    const rows=[
      accessPointDraft('openai',cloud,undefined,'openai',cloudBad),
      accessPointDraft('openai',cloud,cloudBad,'ollama',local),
      accessPointDraft('ollama',local,undefined,'ollama',localBad),
      accessPointDraft('ollama',local,localBad,'ollama',local),
      accessPointDraft('ollama',local,{private:canary},'ollama',local),
      accessPointDraft('ollama',local,undefined,'ollama','https://other.invalid'),
    ];
    for(const row of rows){expect(row).toMatchObject({kind:'invalid',value:''});expect(JSON.stringify(row)).not.toContain(canary);expect(row.notice).toContain('No saved setting has changed');}
  });
  it('offers only canonical valid cloud default/legacy repair without accepting a proxy',()=>{
    expect(accessPointDraft('openai',cloud,undefined,'openai',cloud+'/')).toMatchObject({kind:'legacy-confirm',value:cloud});
    expect(accessPointDraft('openai',cloud,undefined,'openai','https://proxy.invalid/v1')).toMatchObject({kind:'invalid',value:''});
    expect(accessPointDraft('openai',cloud,'', 'ollama',local)).toMatchObject({kind:'default',value:cloud});
  });
});
