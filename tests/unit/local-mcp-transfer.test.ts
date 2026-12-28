import {describe,expect,it,vi} from 'vitest';
import {LOCAL_MCP_STORAGE_KEY,loadLocalMcpInventory} from '../../src/lib/localMcpInventory';
import {boundedMcpTransfer,commitLocalMcpTransfer,discardLocalMcpTransfer,exportLocalMcpTransfer,
  MCP_TRANSFER_LIMIT,prepareLocalMcpTransfer} from '../../src/lib/localMcpTransfer';

const one={name:'Local notes',endpoint:'http://127.0.0.1:8765/mcp'};
const two={name:'Local tools 👩‍💻',endpoint:'http://[::1]:8766/tools'};
const legacy={name:'Old local',endpoint:'http://localhost:8764/mcp'};
const backup=(entries:unknown[]=[],version=1)=>JSON.stringify({format:'manus-local-mcp-endpoints',version,entries});
const fixture=(rows:unknown[]|null=[])=>{
  let raw=rows===null?null:JSON.stringify(rows);
  const storage={getItem:vi.fn((key:string)=>{expect(key).toBe(LOCAL_MCP_STORAGE_KEY);return raw;}),
    setItem:vi.fn((key:string,value:string)=>{expect(key).toBe(LOCAL_MCP_STORAGE_KEY);raw=value;})};
  const observed=loadLocalMcpInventory(storage);
  return {storage,observed,observe:()=>raw,change:(value:string|null)=>{raw=value;},clearWrites:()=>storage.setItem.mockClear()};
};
const live=()=>true;

describe('portable local-only MCP endpoint metadata',()=>{
  it('exports only exact eligible entries, with reversible format characters, then imports them without a model or discovery',()=>{
    const a=fixture([one,two]),b=fixture(null);
    const fetch=vi.spyOn(globalThis,'fetch');
    try{
      const text=exportLocalMcpTransfer(a.storage,a.observed,live);
      expect(text).toContain('\\u200d');expect(text).not.toContain('\u200d');
      expect(JSON.parse(text)).toEqual({format:'manus-local-mcp-endpoints',version:1,entries:[one,two]});
      expect(a.storage.setItem).not.toHaveBeenCalled();
      const review=prepareLocalMcpTransfer(b.storage,b.observed,text,live);
      expect(JSON.parse(review.preview)).toEqual({additions:[one,two],identical:[]});
      expect(b.storage.setItem).not.toHaveBeenCalled();
      expect(commitLocalMcpTransfer(b.storage,review,text,live).entries).toEqual([one,two]);
      expect(b.storage.setItem).toHaveBeenCalledTimes(1);
      expect(fetch).not.toHaveBeenCalled();
      expect(()=>commitLocalMcpTransfer(b.storage,review,text,live)).toThrow(/review changed/);
    }finally{fetch.mockRestore();}
  });
  it('does not silently drop legacy rows on export or overwrite them when merging supported incoming rows',()=>{
    const f=fixture([legacy,one]),text=backup([one,two]);
    expect(()=>exportLocalMcpTransfer(f.storage,f.observed,live)).toThrow(/legacy or unsupported/);
    expect(f.storage.setItem).not.toHaveBeenCalled();
    const review=prepareLocalMcpTransfer(f.storage,f.observed,text,live);
    expect(review.additions).toEqual([two]);expect(review.identical).toEqual([one]);
    const merged=commitLocalMcpTransfer(f.storage,review,text,live);expect(merged.entries).toEqual([legacy,one,two]);
    expect(JSON.parse(f.observe()!)).toEqual([legacy,one,two]);
  });
  it('refuses unsupported destinations, unknown fields, conflicting/duplicate endpoints, duplicate decoded keys and excess bytes',()=>{
    const f=fixture([one]),before=f.observe();
    for(const raw of [
      backup([legacy]),backup([{...two,endpoint:'http://127.0.0.1:80/mcp'}]),
      backup([{...two,endpoint:'https://example.invalid/mcp'}]),
      backup([{...two,endpoint:'http://127.0.0.1:8766/mcp?label=fixture'}]),
      backup([{...two,endpoint:'http://127.0.0.1:8766/mcp#fixture'}]),
      backup([{...two,name:'  noncanonical label  '}]),backup([{...two,name:'invalid\nline'}]),
      backup([{...two,description:'not endpoint metadata'}]),backup([{...one,name:'Conflicting label'}]),backup([two,two]),
      backup([two],2),'{"format":"manus-local-mcp-endpoints","version":1,"entries":[],"extra":[]}',
      '{"format":"manus-local-mcp-endpoints","version":1,"entries":[{"name":"one","n\\u0061me":"two","endpoint":"http://127.0.0.1:8766/mcp"}]}',
      '{"format":"manus-local-mcp-endpoints","version":1,"entries":[{"name":"one","endpoint":"http://127.0.0.1:8766/mcp","__proto__":{}}]}',
      'x'.repeat(MCP_TRANSFER_LIMIT+1),
    ]){
      expect(()=>prepareLocalMcpTransfer(f.storage,f.observed,raw,live)).toThrow();
    }
    expect(boundedMcpTransfer('é'.repeat(MCP_TRANSFER_LIMIT))).toBe(false);
    expect(f.observe()).toBe(before);expect(f.storage.setItem).not.toHaveBeenCalled();
  });
  it('does not normalize or rewrite ambiguous or noncanonical saved metadata during transfer',()=>{
    for(const raw of [
      '[{"name":"discarded","n\\u0061me":"Local notes","endpoint":"http://127.0.0.1:8765/mcp"}]',
      JSON.stringify([{...one,name:'  Local notes  '}]),
      JSON.stringify([{...legacy,endpoint:'http://LOCALHOST:8764/mcp'}]),
    ]){
      const f=fixture();f.change(raw);
      const observed=loadLocalMcpInventory(f.storage);
      expect(()=>exportLocalMcpTransfer(f.storage,observed,live)).toThrow(/ambiguous or noncanonical/);
      expect(()=>prepareLocalMcpTransfer(f.storage,observed,backup([two]),live)).toThrow(/ambiguous or noncanonical/);
      expect(f.observe()).toBe(raw);expect(f.storage.setItem).not.toHaveBeenCalled();
    }
    expect(boundedMcpTransfer(undefined)).toBe(false);
  });
  it('caps actual merged inventory and never writes all-identical or discarded previews',()=>{
    const existing=Array.from({length:8},(_,i)=>({name:'Local '+i,endpoint:'http://127.0.0.1:'+(8800+i)+'/mcp'}));
    const f=fixture(existing);
    expect(()=>prepareLocalMcpTransfer(f.storage,f.observed,backup([two]),live)).toThrow(/exceed/);
    const text=backup([existing[0]]),none=prepareLocalMcpTransfer(f.storage,f.observed,text,live);
    expect(none.additions).toEqual([]);
    expect(()=>commitLocalMcpTransfer(f.storage,none,text,live)).toThrow(/no new endpoints/);
    const g=fixture([one]),fresh=backup([two]),review=prepareLocalMcpTransfer(g.storage,g.observed,fresh,live);
    discardLocalMcpTransfer(review);
    expect(()=>commitLocalMcpTransfer(g.storage,review,fresh,live)).toThrow(/review changed/);
    expect(f.storage.setItem).not.toHaveBeenCalled();expect(g.storage.setItem).not.toHaveBeenCalled();
  });
  it('consumes invalidated reviews and refuses changed raw inventory, input or owner before committing',()=>{
    for(const variant of ['raw','source','owner','forged'] as const){
      const f=fixture([one]),text=backup([two]),review=prepareLocalMcpTransfer(f.storage,f.observed,text,live);
      const prior=f.observe(),replacement=JSON.stringify([legacy]);
      if(variant==='raw')f.change(replacement);
      expect(()=>commitLocalMcpTransfer(f.storage,variant==='forged'?{...review}:review,
        variant==='source'?text+' ':text,variant==='owner'?()=>false:live)).toThrow();
      expect(f.observe()).toBe(variant==='raw'?replacement:prior);expect(f.storage.setItem).not.toHaveBeenCalled();
      if(variant!=='forged')expect(()=>commitLocalMcpTransfer(f.storage,review,text,live)).toThrow();
    }
  });
  it('rechecks visible reviewed ownership after raw storage and setter access, before the only write',()=>{
    for(const variant of ['getItem','setter'] as const){
      const f=fixture([one]),text=backup([two]);let owns=true,armed=false,reads=0;
      const origin=f.storage.getItem,write=f.storage.setItem;
      const storage={getItem:(key:string)=>{
        const value=origin(key);if(armed&&variant==='getItem'&&++reads===2)owns=false;return value;
      },get setItem(){
        if(armed&&variant==='setter')owns=false;return write;
      }};
      const review=prepareLocalMcpTransfer(storage,f.observed,text,()=>owns);armed=true;
      expect(()=>commitLocalMcpTransfer(storage,review,text,()=>owns)).toThrow(/review changed/);
      expect(f.storage.setItem).not.toHaveBeenCalled();expect(JSON.parse(f.observe()!)).toEqual([one]);
    }
  });
});
