import { beforeEach, afterEach, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({invoke: vi.fn(), isTauri: vi.fn()}));
vi.mock('@tauri-apps/api/core', () => native);
const sample = 'fixture-only-not-a-real-key';
async function setup(backend='os-keychain', desktop=true) {
  vi.resetModules();
  const values=new Map<string,string>();
  const storage = {getItem:(k:string)=>values.get(k) ?? null, setItem:(k:string,v:string)=>values.set(k,v), removeItem:(k:string)=>values.delete(k)};
  storage.setItem('agent-config-overrides',JSON.stringify({secrets:{backend:{type:backend},serviceName:'ignored',mappings:[{provider:'openai',secretKey:'ignored'}]}}));
  vi.stubGlobal('localStorage',storage);
  vi.stubGlobal('window',{localStorage:storage,location:{protocol:'tauri:',hostname:'localhost',port:''}});
  native.isTauri.mockReturnValue(desktop);
  const {secretManager:secrets} = await import('../../src/secrets/SecretManager');
  const {useSettingsStore:store,useCredentialActivityStore:activity} = await import('../../src/store/useSettingsStore');
  return {secrets,store,activity,values};
}
beforeEach(()=>{native.invoke.mockReset();});
afterEach(()=>{vi.unstubAllGlobals();});
it('invokes the app-owned provider slot; probing status never fetches keys to JavaScript',async()=>{
  const {secrets,store,values}=await setup();
  native.invoke.mockResolvedValueOnce(undefined);
  await store.getState().setApiKey('openai',sample);
  expect(native.invoke).toHaveBeenCalledWith('vault_set',{provider:'openai',value:sample});
  expect(store.getState().apiKeys.openai.saved).toBe(true);
  expect(secrets.getServiceName()).toBe('ai-agent-platform');
  expect(secrets.getMapping('openai')?.secretKey).toBe('OPENAI_API_KEY');
  native.invoke.mockReset().mockImplementation(async (command,args)=>{if(command==='vault_has')return args.provider==='openai'; throw Error('Unexpected value request');});
  await store.getState().loadApiKeys();
  expect(store.getState().apiKeys.openai).toEqual({saved:true});
  expect(native.invoke.mock.calls.every(([cmd,args])=>cmd==='vault_has'&&Object.keys(args).join()==='provider')).toBe(true);
  expect(JSON.stringify([...values])).not.toContain(sample);
});
it('unknown or locked storage is not reported as missing; failed saves/deletes never claim success or leak backend details',async()=>{
  const {store}=await setup();
  native.invoke.mockResolvedValueOnce(undefined); await store.getState().setApiKey('openai',sample);
  native.invoke.mockRejectedValue('vault_locked');
  await expect(store.getState().deleteApiKey('openai')).rejects.toThrow(/locked/);
  expect(store.getState().apiKeys.openai.saved).toBe(true);
  native.invoke.mockRejectedValue(Error(sample));
  await expect(store.getState().setApiKey('google',sample)).rejects.toThrow(/^Secure key storage is unavailable/);
  expect(store.getState().apiKeys.google).toBeUndefined();
  await store.getState().loadApiKeys();
  expect(store.getState().apiKeys.google).toEqual({saved:false,unavailable:true});
});
it('distinguishes missing, present, and deletion and keeps a late lookup from overriding a new save',async()=>{
  const {secrets,store}=await setup();
  let resolve!:(v:boolean)=>void;
  native.invoke.mockImplementation(async(command,args)=>{
    if(command==='vault_has')return args.provider==='openai'?new Promise<boolean>(r=>{resolve=r;}):false;
    if(command==='vault_get')return null;
  });
  const pending=store.getState().loadApiKeys();
  await store.getState().setApiKey('openai',sample); resolve(false); await pending;
  expect(store.getState().apiKeys.openai.saved).toBe(true);
  expect(await secrets.getSecret('google')).toBeNull();
  await store.getState().deleteApiKey('openai');
  expect(store.getState().apiKeys.openai.saved).toBe(false);
});
it.each(['encrypted-file','memory','aws-secrets-manager'])('never writes or migrates %s storage',async(backend)=>{
  const {secrets,values}=await setup(backend); const before=[...values];
  await expect(secrets.setSecret('openai',sample)).rejects.toThrow(/unavailable/);
  await expect(secrets.getSecret('openai')).rejects.toThrow(/unavailable/);
  await expect(secrets.deleteSecret('openai')).rejects.toThrow(/unavailable/);
  expect([...values]).toEqual(before);
  expect(native.invoke).not.toHaveBeenCalled();
});
it('rejects browser, development origins, unrecognized providers and malformed keys without invoking any native backend',async()=>{
  const {secrets}=await setup('os-keychain', false);
  await expect(secrets.setSecret('openai',sample)).rejects.toThrow(/unavailable/);
  native.isTauri.mockReturnValue(true);
  vi.stubGlobal('window',{location:{protocol:'http:',hostname:'127.0.0.1',port:'1420'}});
  await expect(secrets.setSecret('openai',sample)).rejects.toThrow(/unavailable/);
  await expect(secrets.setSecret('unknown',sample)).rejects.toThrow(/No cloud credential slot/);
  await expect(secrets.setSecret('openai','x\ny')).rejects.toThrow(/single-line/);
  expect(await secrets.hasSecret('ollama')).toBe(false);
  expect(await secrets.getSecret('ollama')).toBeNull();
  expect(native.invoke).not.toHaveBeenCalled();
});

it('allows only each official cloud API base and rejects other destinations without contacting them',async()=>{
  const {cloudCredentialEndpoint:endpoint}=await import('../../src/providers/cloudCredentialEndpoint');
  expect(endpoint('openai')).toBe('https://api.openai.com/v1');
  expect(endpoint('google','https://generativelanguage.googleapis.com/')).toBe('https://generativelanguage.googleapis.com');
  for(const candidate of ['https://example.invalid/v1','https://api.openai.com/another','https://api.anthropic.com','http://api.openai.com/v1','https://api.openai.com/v1?x=1']) {
    expect(()=>endpoint('openai',candidate)).toThrow(/official provider/);
  }
});

it('does not store an accidental secret property in model preferences or trust credential status from legacy settings',async()=>{
  const {store,values}=await setup();
  values.set('ai-agent-settings',JSON.stringify({version:0,state:{modelConfig:{provider:'openai',model:'example',apiKey:sample},apiKeys:{openai:{saved:true}}}}));
  await store.persist.rehydrate();
  expect(store.getState().modelConfig).not.toHaveProperty('apiKey');
  expect(store.getState().apiKeys.openai).toBeUndefined();
  store.getState().setModelConfig({provider:'openai',apiKey:sample});
  expect(store.getState().modelConfig).not.toHaveProperty('apiKey');
  expect(values.get('ai-agent-settings')).not.toContain(sample);
});


it('does not publish an earlier presence lookup across a pending or failed same-provider delete',async()=>{
  const {store,activity,values}=await setup();
  native.invoke.mockResolvedValueOnce(undefined); await store.getState().setApiKey('openai',sample);
  const original=store.getState().apiKeys.openai;
  const priorActivity=activity.getState().byProvider.get('openai');
  const beforeStorage=values.get('ai-agent-settings');
  let resolveHas!:(saved:boolean)=>void;
  let rejectDelete!:(error:unknown)=>void;
  native.invoke.mockImplementation(async(command,args)=>{
    if(command==='vault_has')return args.provider==='openai'?new Promise<boolean>(resolve=>{resolveHas=resolve;}):args.provider==='anthropic';
    if(command==='vault_delete')return new Promise<void>((_,reject)=>{rejectDelete=reject;});
    throw Error('Unexpected native request');
  });
  const scan=store.getState().loadApiKeys();
  const deletion=store.getState().deleteApiKey('openai');
  const pending=activity.getState().byProvider.get('openai');
  expect(pending).not.toBe(priorActivity);
  expect(pending?.pending).toBe(1);
  expect(values.get('ai-agent-settings')).toBe(beforeStorage); // transient activity makes no storage write
  resolveHas(false); await scan;
  expect(store.getState().apiKeys.openai).toBe(original);
  expect(store.getState().apiKeys.anthropic).toEqual({saved:true});
  native.invoke.mockClear();
  await store.getState().loadApiKeys();
  expect(native.invoke.mock.calls.some(([cmd,args])=>cmd==='vault_has'&&args.provider==='openai')).toBe(false);
  rejectDelete('vault_locked'); await expect(deletion).rejects.toThrow(/locked/);
  expect(store.getState().apiKeys.openai).toBe(original);
  expect(activity.getState().byProvider.get('openai')).not.toBe(pending);
  expect(activity.getState().byProvider.get('openai')?.pending).toBe(0);
  expect(JSON.parse(values.get('ai-agent-settings')!).state).not.toHaveProperty('credentialActivity');
});
it('tracks only known credential slots transiently; failures and independent slots never reuse the previous activity object',async()=>{
  const {store,activity,values}=await setup();
  const beforeStorage=values.get('ai-agent-settings');
  let finishSet!:()=>void;
  native.invoke.mockImplementation(async(command,args)=>{
    if(command==='vault_set'&&args.provider==='openai')return new Promise<void>(resolve=>{finishSet=resolve;});
    if(command==='vault_delete'&&args.provider==='google')throw 'vault_locked';
    throw Error('Unexpected native request');
  });
  const saved=store.getState().setApiKey('openai',sample);
  const writing=activity.getState().byProvider.get('openai');
  expect(writing?.pending).toBe(1);
  await expect(store.getState().deleteApiKey('google')).rejects.toThrow(/locked/);
  expect(activity.getState().byProvider.get('openai')).toBe(writing);
  expect(activity.getState().byProvider.get('google')?.pending).toBe(0);
  await expect(store.getState().setApiKey('__proto__',sample)).rejects.toThrow(/slot/);
  expect(activity.getState().byProvider.has('__proto__')).toBe(false);
  expect(values.get('ai-agent-settings')).toBe(beforeStorage);
  finishSet(); await saved;
  expect(activity.getState().byProvider.get('openai')).not.toBe(writing);
  expect(activity.getState().byProvider.get('openai')?.pending).toBe(0);
  expect(JSON.stringify([...values])).not.toContain(sample);
  expect(JSON.parse(values.get('ai-agent-settings')!).state).not.toHaveProperty('credentialActivity');
});
