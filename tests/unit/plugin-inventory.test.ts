import { describe, it, expect } from 'vitest';
import { forgetManifest, loadInventory, MAX_MANIFEST_BYTES, PLUGIN_INVENTORY_KEY, readPluginManifest, saveManifest, updateManifest } from '../../src/lib/pluginInventory';

const sample = { name:'Notebook summary', version:'1.2.3-rc.1+local', description:'A local manifest.' };
function file(body: string, name = 'manifest.json') { return new File([body],name,{type:'application/json'}); }
function storage(): Storage {
  const data = new Map<string,string>();
  return { getItem: k=> data.get(k)??null, setItem: (k,v)=>{data.set(k,v);}, removeItem:k=>{data.delete(k);} } as Storage;
}
describe('local manifest inventory', () => {
  it('projects only three fields, including when a package declares extra metadata', async () => {
    const result=await readPluginManifest(file(JSON.stringify({...sample, permissions:['files'], entryPoint:'unused.js', privateNote:'skip me'})));
    expect(result).toEqual(sample);
    const s=storage(); expect(saveManifest(s,result)).toEqual([sample]); expect(loadInventory(s)).toEqual([sample]);
    expect(forgetManifest(s,result)).toEqual([]); expect(s.getItem(PLUGIN_INVENTORY_KEY)).toBe(null);
  });
  it.each([['', '64 KiB'],[' '.repeat(MAX_MANIFEST_BYTES+1),'64 KiB'],['{}','name'],['null','JSON object'],['[]','JSON object'],
    ['{','UTF-8 JSON'],[JSON.stringify({...sample,version:'1.0.0-01'}),'semantic version'],
    [JSON.stringify({...sample,name:'bad\u202e label'}),'plain text'],[JSON.stringify({...sample,description:'a'.repeat(513)}),'512']])
    ('rejects invalid metadata or size (case %#)', async(body,msg) => { await expect(readPluginManifest(file(body))).rejects.toThrow(msg); });
  it('rejects unsupported files and non-UTF-8 content',async()=>{
    await expect(readPluginManifest(file('{}','plugin.zip'))).rejects.toThrow('.json');
    await expect(readPluginManifest(new File([new Uint8Array([255,254])],'manifest.json'))).rejects.toThrow('UTF-8');
  });
  it('rejects duplicates without updating existing metadata',()=>{
    const s=storage(); saveManifest(s,sample); const before=s.getItem(PLUGIN_INVENTORY_KEY);
    expect(()=>saveManifest(s,{...sample,name:sample.name.toUpperCase(),description:'changed'})).toThrow('already saved');
    expect(s.getItem(PLUGIN_INVENTORY_KEY)).toBe(before);
  });
  it('supports independent versions, limits count, and never silently overwrites invalid storage',()=>{
    const s=storage();
    for(let i=0;i<50;i++) saveManifest(s,{...sample,version:'1.0.'+i});
    expect(()=>saveManifest(s,{...sample,version:'2.0.0'})).toThrow('50 entries');
    s.setItem(PLUGIN_INVENTORY_KEY,'old invalid inventory');
    expect(()=>saveManifest(s,sample)).toThrow('not changed');
    expect(s.getItem(PLUGIN_INVENTORY_KEY)).toBe('old invalid inventory');
  });
});


describe('editing local manifest metadata', () => {
  it('validates and replaces one exact entry while keeping other versions untouched',()=>{
    const s=storage(),other={...sample,version:'2.0.0'};saveManifest(s,sample);saveManifest(s,other);
    const draft={name:'Renamed notes',version:'1.3.0',description:'An edited local reference.',entryPoint:'never persisted'};
    const edited={name:draft.name,version:draft.version,description:draft.description};
    expect(updateManifest(s,sample,draft)).toEqual([edited,other]);
    expect(loadInventory(s)).toEqual([edited,other]);
    expect(s.getItem(PLUGIN_INVENTORY_KEY)).not.toContain('entryPoint');
  });
  it('rejects duplicate IDs and invalid fields without writing',()=>{
    const s=storage(),other={...sample,version:'2.0.0'};saveManifest(s,sample);saveManifest(s,other);
    const before=s.getItem(PLUGIN_INVENTORY_KEY);
    expect(()=>updateManifest(s,sample,{...other,name:other.name.toUpperCase()})).toThrow('already saved');
    expect(()=>updateManifest(s,sample,{...sample,version:'latest'})).toThrow('semantic version');
    expect(()=>updateManifest(s,sample,{...sample,description:''})).toThrow('description');
    expect(s.getItem(PLUGIN_INVENTORY_KEY)).toBe(before);
  });
  it('refuses stale changes or removals based on a different saved record',()=>{
    const s=storage();saveManifest(s,sample);
    const fresh={...sample,description:'Updated in a different view'};
    updateManifest(s,sample,fresh);
    const before=s.getItem(PLUGIN_INVENTORY_KEY);
    expect(()=>updateManifest(s,sample,{...sample,description:'Old view overwrite'})).toThrow('changed or was removed');
    expect(()=>forgetManifest(s,sample)).toThrow('changed or was removed');
    expect(s.getItem(PLUGIN_INVENTORY_KEY)).toBe(before);
    expect(forgetManifest(s,fresh)).toEqual([]);
    expect(()=>updateManifest(s,fresh,sample)).toThrow('changed or was removed');
  });
});
