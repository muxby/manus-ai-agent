import { describe, expect, it } from 'vitest';
import { selectedOllamaTag } from '../../src/providers/localOllama';
import { defaultWizardAccessPoint, discoveredSelection, SetupScanOwner, usableLocalModel, wizardEndpoint, wizardModelDraft } from '../../src/components/onboarding/modelSetupDraft';

const first = 'http://127.0.0.1:12011';
const second = 'http://localhost:12012';
const saved = {provider:'ollama', model:'qwen2.5:1.5b', baseUrl:first};

describe('onboarding model draft', () => {
  it('restores saved local model and exact scoped endpoint but does not call it verified', () => {
    expect(wizardModelDraft(saved,{ollama:first+'/'})).toEqual({
      provider:'ollama',baseUrl:first,cloudModel:'',
      localChoice:{name:saved.model,endpoint:first,kind:'saved'},
    });
    expect(wizardModelDraft({...saved,baseUrl:undefined},{ollama:first}).localChoice)
      .toEqual({name:saved.model,endpoint:first,kind:'saved'});
  });
  it('uses the canonical provider defaults even when registry omits a base URL', () => {
    expect(defaultWizardAccessPoint('ollama')).toBe('http://localhost:11434');
    expect(defaultWizardAccessPoint('anthropic')).toBe('https://api.anthropic.com');
    expect(defaultWizardAccessPoint('openai')).toBe('https://api.openai.com/v1');
    expect(defaultWizardAccessPoint('google')).toBe('https://generativelanguage.googleapis.com');
    expect(wizardEndpoint('anthropic','')).toBe('https://api.anthropic.com');
    expect(wizardEndpoint('ollama','')).toBe('http://localhost:11434');
  });
  it('retains a saved cloud model, not the registry default', () => {
    expect(wizardModelDraft({provider:'openai',model:'synthetic-cloud-model',baseUrl:'https://api.openai.com/v1'},{}))
      .toMatchObject({provider:'openai',cloudModel:'synthetic-cloud-model',baseUrl:'https://api.openai.com/v1'});
  });
  it('switches provider with no cross-provider base URL/model inheritance', () => {
    const draft=wizardModelDraft(saved,{openai:'https://api.openai.com/v1'},'openai');
    expect(draft).toMatchObject({provider:'openai',baseUrl:'https://api.openai.com/v1'});
    expect(draft.cloudModel).not.toEqual(saved.model);
    expect(draft.localChoice).toBeUndefined();
    expect(wizardModelDraft({provider:'openai',model:'example',baseUrl:'https://api.openai.com/v1'},{ollama:first},'ollama'))
      .toEqual({provider:'ollama',baseUrl:first,cloudModel:'',localChoice:undefined});
  });
  it('blocks unsupported selection rather than silently substituting another provider', () => {
    expect(wizardModelDraft({provider:'unsupported',model:'test'},{}))
      .toEqual({provider:'',baseUrl:'',cloudModel:''});
    expect(()=>wizardEndpoint('unsupported',first)).toThrow(/not supported/);
  });
  it('does not retain a model for invalid or conflicting legacy access points', () => {
    expect(wizardModelDraft(saved,{ollama:'https://remote.invalid'}).localChoice).toBeUndefined();
    expect(wizardModelDraft(saved,{ollama:second}).localChoice).toBeUndefined();
    expect(()=>wizardEndpoint('ollama','https://remote.invalid')).toThrow(/loopback/);
    expect(()=>wizardEndpoint('openai',first)).toThrow(/official provider/);
  });
  it('hides unsafe stored primary/scoped endpoint text and requires deliberate repair, not automatic default',()=>{
    const canary='SYNTHETIC_PRIVATE_WIZARD_URL_CANARY';
    const invalidCloud='https://fixture:'+canary+'@api.openai.com/v1';
    const invalidLocal='http://fixture:'+canary+'@localhost:11434';
    const rows=[
      wizardModelDraft({provider:'openai',model:'fixture-model',baseUrl:invalidCloud},{}),
      wizardModelDraft({provider:'openai',model:'fixture-model',baseUrl:'https://api.openai.com/v1'},{openai:invalidCloud}),
      wizardModelDraft({...saved,baseUrl:invalidLocal},{}),
      wizardModelDraft(saved,{ollama:invalidLocal}),
      wizardModelDraft({...saved,baseUrl:{private:canary}},{}),
      wizardModelDraft(saved,{ollama:{private:canary}}),
    ];
    for(const row of rows){
      expect(row).toMatchObject({baseUrl:'',requiresExplicitEndpoint:true});
      expect(row.localChoice).toBeUndefined(); expect(JSON.stringify(row)).not.toContain(canary);
      expect(()=>wizardEndpoint(row.provider,row.baseUrl,row.requiresExplicitEndpoint)).toThrow(/explicitly choose the default/);
      const chosen=defaultWizardAccessPoint(row.provider);
      expect(wizardEndpoint(row.provider,chosen,row.requiresExplicitEndpoint)).toBe(chosen);
    }
  });
  it('preserves a safe unbound selected loopback draft when the scoped setting is empty',()=>{
    const draft=wizardModelDraft(saved,{ollama:''});
    expect(draft.baseUrl).toBe(first);expect(draft.localChoice).toEqual({name:saved.model,endpoint:first,kind:'saved'});
    expect(draft.requiresExplicitEndpoint).toBeUndefined();
  });
  it.each(['',' ', 'local:', 'local:local:qwen2.5:1.5b', 'local: local:qwen2.5:1.5b',
    'qwen\u00ad', 'qwen\u200b', 'qwen\u202e', 'qwen\u0000', 'x'.repeat(257), 'qwen'+' '.repeat(253)])
    ('does not preselect a saved tag rejected by the runtime validator %j',model=>{
      expect(selectedOllamaTag(model)).toBeUndefined();
      for(const points of [{},{ollama:first}])
        expect(wizardModelDraft({...saved,model},points)).toEqual({provider:'ollama',baseUrl:first,cloudModel:'',localChoice:undefined});
    });
  it.each(['qwen\u2028name','qwen\u2029name'])('preserves the wizard display rejection for a runtime-accepted separator tag %j',model=>{
    expect(selectedOllamaTag(model)).toBe(model);
    for(const points of [{},{ollama:first}])
      expect(wizardModelDraft({...saved,model},points).localChoice).toBeUndefined();
  });
  it('normalizes the existing local model marker without inheriting another endpoint',()=>{
    const choice=wizardModelDraft({...saved,model:' local:qwen2.5:1.5b '},{}).localChoice;
    expect(usableLocalModel(choice,first)).toBe('qwen2.5:1.5b');
    expect(usableLocalModel(choice,second)).toBe('');
    expect(usableLocalModel(choice,undefined)).toBe('');
  });
  it('retains the exact prior alias for an equivalent eligible tag on the same endpoint only',()=>{
    const previous=wizardModelDraft({...saved,model:'llama3.2'},{}).localChoice;
    const tagged=wizardModelDraft({...saved,model:'llama3.2:latest'},{}).localChoice;
    const discovered={name:'llama3.2',endpoint:first,kind:'discovered'};
    expect(discoveredSelection(['llama3.2:latest','other'],first,previous)).toEqual(discovered);
    expect(discoveredSelection(['llama3.2:latest'],first,previous)).toEqual(discovered);
    expect(discoveredSelection(['llama3.2','other'],first,tagged)).toEqual({...discovered,name:'llama3.2:latest'});
    expect(discoveredSelection(['llama3.2:3b','other'],first,previous)).toBeUndefined();
    expect(discoveredSelection(['llama3.2:latest','other'],second,previous)).toBeUndefined();
    expect(discoveredSelection(['llama3.2:latest'],second,previous)).toEqual({name:'llama3.2:latest',endpoint:second,kind:'discovered'});
    expect(discoveredSelection(['other'],first,previous)).toEqual({name:'other',endpoint:first,kind:'discovered'});
  });
  it('selects exactly the current choice when still installed, otherwise requires an explicit multi-model selection',()=>{
    const previous=wizardModelDraft(saved,{}).localChoice;
    expect(discoveredSelection(['other',saved.model],first,previous))
      .toEqual({name:saved.model,endpoint:first,kind:'discovered'});
    expect(discoveredSelection(['other','third'],first,previous)).toBeUndefined();
    expect(discoveredSelection(['other',saved.model],second,previous)).toBeUndefined();
    expect(discoveredSelection(['other'],second,previous)).toEqual({name:'other',endpoint:second,kind:'discovered'});
    expect(discoveredSelection([],first,previous)).toBeUndefined();
  });
});

describe('one explicit onboarding discovery owner',()=>{
  it('cancels and invalidates a pending result, even if its finally completes after a new request',()=>{
    const owner=new SetupScanOwner();
    const old=owner.begin(first)!;
    expect(old.endpoint).toBe(first);
    expect(owner.begin(second)).toBeUndefined();
    expect(owner.owns(old)).toBe(true);
    expect(owner.cancel()).toBe(true);
    expect(old.controller.signal.aborted).toBe(true);
    const fresh=owner.begin(second)!;
    expect(owner.owns(old)).toBe(false);
    expect(owner.finish(old)).toBe(false);
    expect(owner.owns(fresh)).toBe(true);
    expect(owner.finish(fresh)).toBe(true);
    expect(owner.owns(fresh)).toBe(false);
    expect(owner.cancel()).toBe(false);
  });
  it('leaving setup invalidates a pending response without starting another scan',()=>{
    const owner=new SetupScanOwner();
    const ticket=owner.begin(first)!;
    owner.cancel();
    expect(ticket.controller.signal.aborted).toBe(true);
    expect(owner.owns(ticket)).toBe(false);
    expect(owner.finish(ticket)).toBe(false);
    expect(owner.cancel()).toBe(false);
  });
});
