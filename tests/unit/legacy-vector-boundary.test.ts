import {describe,expect,it,vi} from 'vitest';
import {VectorMemory} from '../../src/agent-core/memory/vector';
import {EmbeddingService,type VectorStore} from '../../src/db/vector';
describe('pre-digest memory compatibility boundary',()=>{
  it('never opens, searches across sessions, stores raw tasks, or provides legacy context for system prompts',async()=>{
    const driver={open:vi.fn(),search:vi.fn(),upsert:vi.fn(),deleteBySession:vi.fn()};
    const legacy=new VectorMemory(driver as unknown as VectorStore);
    await legacy.init();expect(await legacy.retrieve('private question')).toEqual([]);
    await expect(legacy.storeMemory('Task and answer',{sessionId:'session_123'})).rejects.toThrow('Unscoped');
    expect(driver.open).not.toHaveBeenCalled();expect(driver.search).not.toHaveBeenCalled();expect(driver.upsert).not.toHaveBeenCalled();
    await expect(legacy.deleteBySession('invalid session')).rejects.toThrow();expect(driver.deleteBySession).not.toHaveBeenCalled();
    await legacy.deleteBySession('session_123');expect(driver.deleteBySession).toHaveBeenCalledWith('session_123');
  });
  it('replaces zero-vector stub with explicit isolated local corpus embeddings',async()=>{
    const service=EmbeddingService.getInstance();await expect(service.embed('x')).rejects.toThrow('fitted');
    const sky=await service.loadModel(['telescope galaxy','galaxy stars','asteroid telescope']);
    const food=await service.loadModel(['bake bread','bake cake','simmer sauce']);
    const a=await service.embed('telescope',sky),b=await service.embed('telescope',food);
    expect(a.length).toBe(sky.dimension);expect(Array.from(a).every(Number.isFinite)).toBe(true);
    expect(Math.hypot(...a)).toBeGreaterThan(0);expect(Math.hypot(...b)).toBe(0);
    await expect(service.loadModel([])).rejects.toThrow();
  });
});
