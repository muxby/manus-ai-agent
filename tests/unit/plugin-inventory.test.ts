import { describe, it, expect } from 'vitest';
import { forgetManifest, loadInventory, MAX_MANIFEST_BYTES, PLUGIN_INVENTORY_KEY, readPluginManifest, saveManifest } from '../../src/lib/pluginInventory';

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
