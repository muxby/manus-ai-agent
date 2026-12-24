import { describe, it, expect } from 'vitest';
import {
  commitInventoryImport, discardInventoryImport, exportInventoryTransfer, loadInventory, MAX_INVENTORY_TRANSFER_BYTES,
  PLUGIN_INVENTORY_KEY, prepareInventoryImport, saveManifest,
} from '../../src/lib/pluginInventory';

const saved={name:'Notebook',version:'1.0.0',description:'Visible metadata.'};
const additional={name:'Other',version:'2.0.0-beta.2',description:'Only local text.'};
function storage():Storage{
  const data=new Map<string,string>();
  return {getItem:k=>data.get(k)??null,setItem:(k,v)=>{data.set(k,v);},removeItem:k=>{data.delete(k);}} as Storage;
}
const backup=(entries:unknown[])=>({format:'manus-plugin-inventory',version:1,entries});
const file=(raw:unknown,name='inventory.json')=>new File([typeof raw==='string'?raw:JSON.stringify(raw)],name,{type:'application/json'});

describe('bounded inert plugin inventory transfer',()=>{
  it('exports only visible metadata and round-trips an exact preview without writing until confirmation',async()=>{
    const source=storage(),target=storage();
    source.setItem('credentials','INVISIBLE_SECRET');
    source.setItem(PLUGIN_INVENTORY_KEY,JSON.stringify({version:1,entries:[{...saved,entryPoint:'unused.js',secret:'INVISIBLE_VALUE'},additional]}));
    const text=exportInventoryTransfer(source);
    expect(JSON.parse(text)).toEqual(backup([saved,additional]));
    expect(text).not.toMatch(/INVISIBLE|unused.js|entryPoint/);
    saveManifest(target,saved);
    const before=target.getItem(PLUGIN_INVENTORY_KEY);
    const plan=await prepareInventoryImport(target,file(text));
    expect(plan).toEqual({additions:[additional],identical:[saved]});
    expect(Object.isFrozen(plan)).toBe(true);expect(Object.isFrozen(plan.additions[0])).toBe(true);
    expect(target.getItem(PLUGIN_INVENTORY_KEY)).toBe(before);
    expect(commitInventoryImport(target,plan)).toEqual([saved,additional]);
    expect(loadInventory(target)).toEqual([saved,additional]);
    expect(()=>commitInventoryImport(target,plan)).toThrow('expired');
  });
  it.each([
    [{...backup([saved]),config:{url:'https://example.invalid'}},'version 1'],
    [backup([{...saved,entryPoint:'bad.js'}]),'only name'],
    [backup([{...saved,apiKey:'fake-secret'}]),'only name'],
    [backup([{...saved,permissions:['network']}]),'only name'],
    [backup([saved,{...saved,name:'NOTEBOOK'}]),'duplicate'],
    [backup([{...saved,version:'latest'}]),'semantic version'],
    [backup([{...saved,name:'unsafe\u202e label'}]),'plain text'],
    [{...backup([saved]),version:2},'version 1'],
    [backup(Array.from({length:51},(_,i)=>({...saved,version:'1.0.'+i}))),'50 entries'],
  ])('rejects unsupported, ambiguous or over-cap parsed inventory %# without a write',async(raw,message)=>{
    const s=storage();saveManifest(s,additional);const before=s.getItem(PLUGIN_INVENTORY_KEY);
    await expect(prepareInventoryImport(s,file(raw))).rejects.toThrow(message);
    expect(s.getItem(PLUGIN_INVENTORY_KEY)).toBe(before);
  });
  it('rejects unsupported filenames, malformed/non-UTF8 and oversized data',async()=>{
    const s=storage();
    for(const [f,expected] of [
      [file(backup([saved]),'plugin.zip'),'.json inventory'],
      [file('{'),'UTF-8 JSON'],
      [new File([new Uint8Array([255,254])],'inventory.json'),'UTF-8 JSON'],
      [file(' '.repeat(MAX_INVENTORY_TRANSFER_BYTES+1)),'128 KiB'],
      [file(''),'128 KiB'],
    ] as const)await expect(prepareInventoryImport(s,f)).rejects.toThrow(expected);
    expect(s.getItem(PLUGIN_INVENTORY_KEY)).toBe(null);
  });
  it('rejects an identity conflict and capacity excess atomically, without adding other rows',async()=>{
    const s=storage();saveManifest(s,saved);let before=s.getItem(PLUGIN_INVENTORY_KEY);
    await expect(prepareInventoryImport(s,file(backup([additional,{...saved,name:'NOTEBOOK',description:'Changed'}])))).rejects.toThrow('conflicts');
    expect(s.getItem(PLUGIN_INVENTORY_KEY)).toBe(before);
    for(let i=1;i<50;i++)saveManifest(s,{...saved,version:'1.0.'+i});
    before=s.getItem(PLUGIN_INVENTORY_KEY);
    await expect(prepareInventoryImport(s,file(backup([additional])))).rejects.toThrow('50 entries');
    expect(s.getItem(PLUGIN_INVENTORY_KEY)).toBe(before);
  });
  it('refuses stale storage, revoked and forged plans, and changed storage recipients',async()=>{
    const s=storage();saveManifest(s,saved);
    const plan=await prepareInventoryImport(s,file(backup([additional])));
    const unrelated={...saved,version:'3.0.0'};saveManifest(s,unrelated);
    const fresh=s.getItem(PLUGIN_INVENTORY_KEY);
    expect(()=>commitInventoryImport(s,plan)).toThrow('changed since preview');
    expect(s.getItem(PLUGIN_INVENTORY_KEY)).toBe(fresh);
    expect(()=>commitInventoryImport(s,plan)).toThrow('expired');
    const revoked=await prepareInventoryImport(s,file(backup([additional])));
    discardInventoryImport(revoked);
    expect(()=>commitInventoryImport(s,revoked)).toThrow('expired');
    const bound=await prepareInventoryImport(s,file(backup([additional])));
    expect(()=>commitInventoryImport(storage(),bound)).toThrow('expired');
    expect(()=>commitInventoryImport(s,{additions:[additional],identical:[]})).toThrow('expired');
    expect(s.getItem(PLUGIN_INVENTORY_KEY)).toBe(fresh);
  });
  it('does not write when there are zero additions, malformed storage, or a quota failure',async()=>{
    const s=storage();saveManifest(s,saved);let before=s.getItem(PLUGIN_INVENTORY_KEY);
    const noNew=await prepareInventoryImport(s,file(backup([saved])));
    expect(()=>commitInventoryImport(s,noNew)).toThrow('No new');
    expect(s.getItem(PLUGIN_INVENTORY_KEY)).toBe(before);
    const plan=await prepareInventoryImport(s,file(backup([additional])));
    const write=s.setItem;
    s.setItem=()=>{throw new DOMException('Synthetic quota denial','QuotaExceededError');};
    expect(()=>commitInventoryImport(s,plan)).toThrow('Synthetic quota denial');
    expect(s.getItem(PLUGIN_INVENTORY_KEY)).toBe(before);
    s.setItem=write;
    expect(()=>commitInventoryImport(s,plan)).toThrow('expired');
    s.setItem(PLUGIN_INVENTORY_KEY,'corrupt saved inventory');before=s.getItem(PLUGIN_INVENTORY_KEY);
    expect(()=>exportInventoryTransfer(s)).toThrow('not changed');
    await expect(prepareInventoryImport(s,file(backup([additional])))).rejects.toThrow('not changed');
    expect(s.getItem(PLUGIN_INVENTORY_KEY)).toBe(before);
  });
});
