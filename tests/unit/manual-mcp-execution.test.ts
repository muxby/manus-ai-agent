import {afterEach,describe,expect,it,vi} from 'vitest';
import {discoverLocalMCP,executeManualMCP} from '../../src/agent-core/mcp';
import {prepareManualProposal} from '../../src/agent-core/mcp/ManualToolContract';
const endpoint='http://127.0.0.1:8765/mcp';
const metadata={name:'echo_count',description:'Synthetic echo',inputSchema:{type:'object',properties:{text:{type:'string',maxLength:60}},required:['text'],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}};
const info={name:'Sample fixture',version:'1'};
type Mode='normal'|'changed'|'cancel'|'large'|'rpc-error';
function fixture(mode:Mode='normal',abort?:AbortController,onRequest?:(method:string,session:number)=>void) {
  const calls:Array<{method:string;url:string;params:unknown;headers:Headers;credentials:RequestCredentials|undefined;redirect:RequestRedirect|undefined}>=[];
  let session=0;
  vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
    const rpc=JSON.parse(String(init.body)),headers=new Headers(init.headers);
    calls.push({method:rpc.method,url,params:rpc.params,headers,credentials:init.credentials,redirect:init.redirect});
    onRequest?.(rpc.method,session);
    const reply=(result:unknown)=>Response.json({jsonrpc:'2.0',id:rpc.id,result});
    if(rpc.method==='initialize'){
      session++;
      return Response.json({jsonrpc:'2.0',id:rpc.id,result:{protocolVersion:'2025-11-25',serverInfo:info,capabilities:{tools:{}}}},
        {headers:{'MCP-Session-Id':'fixture-session-'+session}});
    }
    if(rpc.method==='notifications/initialized')return new Response(null,{status:202});
    if(rpc.method==='tools/list'){
      if(mode==='cancel'&&session===2)abort?.abort();
      return reply({tools:[mode==='changed'&&session===2?{...metadata,description:'Changed'}:metadata]});
    }
    if(rpc.method==='tools/call') {
      if(mode==='rpc-error')return Response.json({jsonrpc:'2.0',id:3,error:{code:-32000,message:'fake error'}});
      return reply({content:[{type:'text',text:mode==='large'?'x'.repeat(18*1024):'<b>literal echo</b>\u202e'}],isError:false});
    }
    throw Error('Unexpected request');
  }));
  return calls;
}
afterEach(()=>vi.unstubAllGlobals());
describe('manual local MCP execution',()=>{
  it('executes the exact immutable args once after fresh same-session discovery, never forwards credentials',async()=>{
    const calls=fixture();
    const discovery=await discoverLocalMCP(endpoint);
    const proposal=prepareManualProposal(discovery.tools[0].manual!,{text:'literal hello'});
    expect(calls.map(x=>x.method)).toEqual(['initialize','notifications/initialized','tools/list']);
    const forged={...proposal,manifest:{...proposal.manifest,endpoint:'http://127.0.0.1:9999/mcp'}};
    await expect(executeManualMCP(forged)).rejects.toThrow();
    expect(calls).toHaveLength(3);
    const result=await executeManualMCP(proposal);
    expect(result.isError).toBe(false);
    expect(result.resultJson).toContain('<b>literal echo</b>\\u202e');
    const call=calls.at(-1)!;
    expect(call.params).toEqual({name:'echo_count',arguments:{text:'literal hello'}});
    expect(call.headers.get('MCP-Session-Id')).toBe('fixture-session-2');
    expect(call.headers.get('MCP-Protocol-Version')).toBe('2025-11-25');
    expect(calls.every(x=>x.url===endpoint&&x.credentials==='omit'&&x.redirect==='error')).toBe(true);
    expect(calls.map(x=>x.method)).toEqual(['initialize','notifications/initialized','tools/list','initialize','notifications/initialized','tools/list','tools/call']);
    await expect(executeManualMCP(proposal)).rejects.toThrow(/already used/);
    expect(calls.filter(x=>x.method==='tools/call')).toHaveLength(1);
  });
  it('does not invoke the tool if the server contract changes',async()=>{
    const calls=fixture('changed');
    const proposal=prepareManualProposal((await discoverLocalMCP(endpoint)).tools[0].manual!,{text:'approved'});
    await expect(executeManualMCP(proposal)).rejects.toThrow(/contract changed/);
    expect(calls.some(x=>x.method==='tools/call')).toBe(false);
  });
  it('cancellation during fresh contract discovery prevents dispatch',async()=>{
    const controller=new AbortController(),calls=fixture('cancel',controller);
    const proposal=prepareManualProposal((await discoverLocalMCP(endpoint)).tools[0].manual!,{text:'approved'});
    await expect(executeManualMCP(proposal,controller.signal)).rejects.toThrow();
    expect(calls.some(x=>x.method==='tools/call')).toBe(false);
  });
  it('consumes a revoked one-time proposal without any new network request',async()=>{
    const calls=fixture();
    const proposal=prepareManualProposal((await discoverLocalMCP(endpoint)).tools[0].manual!,{text:'approved'});
    const before=calls.length;let valid=false;
    await expect(executeManualMCP(proposal,undefined,()=>valid)).rejects.toThrow(/owner changed.*Nothing was called/);
    expect(calls).toHaveLength(before);
    valid=true;
    await expect(executeManualMCP(proposal,undefined,()=>valid)).rejects.toThrow(/already used/);
    expect(calls).toHaveLength(before);
  });
  it.each(['initialize','notifications/initialized','tools/list'] as const)(
    'rechecks current owner before the next dispatch when retired during %s',async(retireAt)=>{
      let armed=false,valid=true;
      const calls=fixture('normal',undefined,method=>{if(armed&&method===retireAt)valid=false;});
      const proposal=prepareManualProposal((await discoverLocalMCP(endpoint)).tools[0].manual!,{text:'approved'});
      armed=true;
      await expect(executeManualMCP(proposal,undefined,()=>valid)).rejects.toThrow(/owner changed.*Nothing was called/);
      expect(calls.filter(x=>x.method==='tools/call')).toHaveLength(0);
      const ordered=['initialize','notifications/initialized','tools/list'];
      expect(calls.slice(3).map(x=>x.method)).toEqual(ordered.slice(0,ordered.indexOf(retireAt)+1));
      valid=true;
      await expect(executeManualMCP(proposal,undefined,()=>valid)).rejects.toThrow(/already used/);
      expect(calls.filter(x=>x.method==='tools/call')).toHaveLength(0);
  });
  it('discard late result after a dispatched tool retires its owner, and never retry',async()=>{
    let valid=true;
    const calls=fixture('normal',undefined,method=>{if(method==='tools/call')valid=false;});
    const proposal=prepareManualProposal((await discoverLocalMCP(endpoint)).tools[0].manual!,{text:'approved'});
    await expect(executeManualMCP(proposal,undefined,()=>valid)).rejects.toThrow(/server may already have run/);
    expect(calls.filter(x=>x.method==='tools/call')).toHaveLength(1);
    valid=true;
    await expect(executeManualMCP(proposal,undefined,()=>valid)).rejects.toThrow(/already used/);
    expect(calls.filter(x=>x.method==='tools/call')).toHaveLength(1);
  });
  it.each(['large','rpc-error'] as const)('does not retry when dispatched outcome has %s',async mode=>{
    const calls=fixture(mode);
    const proposal=prepareManualProposal((await discoverLocalMCP(endpoint)).tools[0].manual!,{text:'approved'});
    await expect(executeManualMCP(proposal)).rejects.toThrow('server may already have run');
    expect(calls.filter(x=>x.method==='tools/call')).toHaveLength(1);
    await expect(executeManualMCP(proposal)).rejects.toThrow(/already used/);
    expect(calls.filter(x=>x.method==='tools/call')).toHaveLength(1);
  });
  it('never authorizes a fabricated or normalized-alias manual proposal',async()=>{
    const calls=fixture();
    await expect(discoverLocalMCP('http://localhost:8765/mcp')).rejects.toThrow('Only loopback HTTP');
    await expect(executeManualMCP({manifest:{endpoint:'http://127.0.0.1:8765/mcp'}} as never)).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});
