import {afterEach,expect,it,vi} from 'vitest';

vi.mock('../../src/lib/ipc',()=>({invoke:vi.fn()}));
vi.mock('../../src/ipclib/BackendAdapter',()=>({backendAdapter:{}}));
vi.mock('../../src/secrets/SecretManager',()=>({secretManager:{}}));
vi.mock('@tauri-apps/api/event',()=>{throw Error('Synthetic unavailable native event module');});
import {listen,agentIPC} from '../../src/lib/tauri';

afterEach(()=>vi.unstubAllGlobals());
it('native agent event subscription never falls back to a misleading local readiness bus',async()=>{
  vi.stubGlobal('window',{__TAURI_INTERNALS__:{}});
  for(const name of ['agent:start','agent:event'])
    await expect(listen(name,()=>{})).rejects.toThrow();
});
it('ordinary browser preview still uses the local event bus for actual local tasks',async()=>{
  vi.stubGlobal('window',{});
  const start=vi.fn(),record=vi.fn(),unstart=await listen('agent:start',start),unrecord=await listen('agent:event',record);
  const scope={runId:'fixture',sessionId:'local'};
  try{
    await agentIPC.start('synthetic',scope);await agentIPC.abort(scope.runId);
    expect(start).toHaveBeenCalledOnce();expect(record).toHaveBeenCalledOnce();
  }finally{await agentIPC.abort(scope.runId);unstart();unrecord();}
});
