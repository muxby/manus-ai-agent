import {afterAll,beforeEach,describe,expect,it,vi} from 'vitest';
vi.hoisted(()=>{
  const storage=new Map<string,string>();
  vi.stubGlobal('localStorage',{
    getItem:(key:string)=>storage.get(key)??null,
    setItem:(key:string,value:string)=>{storage.set(key,value);},
    removeItem:(key:string)=>{storage.delete(key);},
  });
});
import {composerModelPreference} from '../../src/lib/composerModelPreference';
import {composerDrafts} from '../../src/lib/composerDrafts';
import {useAgentStore,type AgentSession} from '../../src/store/useAgentStore';

const endpoint='http://localhost:11434';
const summary=(provider:unknown,model:unknown,baseUrl?:unknown,bound?:unknown)=>composerModelPreference(
  {provider,model,baseUrl},bound,endpoint);

describe('passive composer model preference',()=>{
  it('does not probe local availability or guess working inference',()=>{
    const fetchSpy=vi.spyOn(globalThis,'fetch');
    try{
      expect(summary('ollama','local:qwen2.5:1.5b')).toEqual({
        title:'Primary preference: Ollama / qwen2.5:1.5b',
        detail:'No API key needed. Server and selected tag are checked when a task starts; on-device inference is unverified.',
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    }finally{fetchSpy.mockRestore();}
  });
  it('refuses unchecked legacy and invalid first-hop labels without exposing addresses',()=>{
    for(const [base,bound] of [['http://127.0.0.1:12001',undefined],[undefined,'https://REMOTE-ENDPOINT-CANARY.invalid'],[undefined,{}]]){
      const value=summary('ollama','qwen2.5:1.5b',base,bound);
      expect(value.detail).toContain('Confirm the Ollama loopback access point');
      expect(JSON.stringify(value)).not.toMatch(/12001|REMOTE-ENDPOINT-CANARY/);
    }
    expect(summary('ollama','qwen2.5:1.5b','http://127.0.0.1:12001','http://127.0.0.1:12001').detail).toContain('checked when a task starts');
  });
  it('suppresses malformed or unsupported identifiers instead of claiming readiness',()=>{
    const unsupported=summary('UNKNOWN-PROVIDER-CANARY','SECRET-MODEL-CANARY');
    expect(unsupported.title).toBe('Unsupported model preference');
    expect(JSON.stringify(unsupported)).not.toMatch(/UNKNOWN-PROVIDER-CANARY|SECRET-MODEL-CANARY/);
    for(const invalid of ['',null,'local:local:qwen','one\nCONTROL-CANARY','https://URL-CANARY.invalid','X'.repeat(257)]){
      const value=summary('ollama',invalid);
      expect(value.title).toBe('Primary preference: Ollama (review model name)');
      expect(value.detail).toContain('Review the selected Ollama model tag');
      expect(JSON.stringify(value)).not.toMatch(/CONTROL-CANARY|URL-CANARY/);
    }
    expect(summary('openai','https://URL-CANARY.invalid').title).toBe('Primary preference: OpenAI (review model name)');
    expect(summary('openai','MODEL\n').title).toBe('Primary preference: OpenAI (review model name)');
  });
  it('uses only existing key-presence metadata, distinguishing unknown, absent, unavailable and last-known saved',()=>{
    const cloud={provider:'anthropic',model:'claude-3-5-sonnet-20241022'};
    const current=(presence?:{saved:boolean;unavailable?:boolean},pending=false)=>composerModelPreference(cloud,undefined,endpoint,presence,pending);
    expect(current().detail).toContain('API key presence is unverified');
    expect(current({saved:false}).detail).toContain('No readable API key was found previously');
    expect(current({saved:false,unavailable:true}).detail).toContain('Credential storage was unavailable');
    expect(current({saved:true}).detail).toContain('service and model access are unverified');
    expect(current({saved:true},true).detail).toContain('Credential change in progress');
  });
});


describe('direct model settings entry',()=>{
  const a:AgentSession={id:'model-owner-a',title:'A',status:'idle',timestamp:1};
  const b:AgentSession={id:'model-owner-b',title:'B',status:'idle',timestamp:2};
  beforeEach(()=>useAgentStore.setState({view:'workspace',settingsEntry:null,sessions:[a,b],currentSessionId:a.id}));
  afterAll(()=>{
    useAgentStore.setState({view:'workspace',settingsEntry:null,sessions:[],currentSessionId:null});
    vi.unstubAllGlobals();
  });
  it('rejects retired or ambiguous owner and admits only the exact current draft scope',()=>{
    const stale=composerDrafts.getScope();
    useAgentStore.getState().setCurrentSession(b.id);useAgentStore.getState().setCurrentSession(a.id);
    expect(composerDrafts.getScope()).not.toBe(stale);
    useAgentStore.getState().openModelSettings(stale);
    expect(useAgentStore.getState().view).toBe('workspace');
    useAgentStore.setState({sessions:[a,{...a}],currentSessionId:a.id});
    expect(composerDrafts.getScope().owner).toBeUndefined();
    useAgentStore.getState().openModelSettings(composerDrafts.getScope());
    expect(useAgentStore.getState().view).toBe('workspace');
    useAgentStore.setState({sessions:[a,b],currentSessionId:a.id});
    const exact=composerDrafts.getScope();
    useAgentStore.getState().openModelSettings(exact);
    expect(useAgentStore.getState().view).toBe('settings');
    expect(useAgentStore.getState().settingsEntry?.scope).toBe(exact);
    expect(JSON.parse(localStorage.getItem('manus-agent-store')!).state).not.toHaveProperty('settingsEntry');
    useAgentStore.getState().setView('workspace');
    expect(useAgentStore.getState().settingsEntry).toBeNull();
    useAgentStore.getState().setView('settings');
    expect(useAgentStore.getState().settingsEntry).toBeNull();
  });
});
