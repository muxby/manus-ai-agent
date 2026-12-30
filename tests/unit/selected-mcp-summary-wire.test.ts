import {it,expect} from 'vitest';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {discoverLocalMCP,executeManualMCP,readEligibleManualMcpText} from '../../src/agent-core/mcp/MCPClient';
import {prepareManualProposal} from '../../src/agent-core/mcp/ManualToolContract';
import {prepareMcpResultSummaryReview,discardMcpResultSummaryReview,executeMcpResultSummary} from '../../src/agent-core/mcp/manualMcpModelSuggestion';
import {prepareSelectedMcpResultReview,executeSelectedMcpResultReview,discardSelectedMcpResultReview} from '../../src/agent-core/mcp/selectedResultInterpretation';
const model='qwen2.5:1.5b';
it('selected-only exact real loopback text receipt + captured envelope shape; manual parser remains closed and selected requests never replay',async()=>{
  const calls:string[]=[],posts:string[]=[];
  let hold=false,received!:()=>void,peerClosed!:()=>void;
  const arrived=new Promise<void>(resolve=>{received=resolve;}),closed=new Promise<void>(resolve=>{peerClosed=resolve;});
  const server=createServer(async(req,res)=>{
    const chunks:Buffer[]=[];for await(const part of req)chunks.push(part);
    calls.push(req.method+' '+req.url);
    if(req.headers.cookie||req.headers.authorization||req.headers.referer){res.writeHead(403).end();return;}
    const send=(data:unknown,headers={})=>res.writeHead(200,{'Content-Type':'application/json',...headers}).end(JSON.stringify(data));
    if(req.url==='/mcp'){
      const rpc=JSON.parse(Buffer.concat(chunks).toString()),reply=(result:unknown,headers={})=>send({jsonrpc:'2.0',id:rpc.id,result},headers);
      if(rpc.method==='initialize')reply({protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'Disposable count',version:'1'}},{'MCP-Session-Id':'counter'});
      else if(rpc.method==='notifications/initialized')res.writeHead(202).end();
      else if(rpc.method==='tools/list')reply({tools:[{name:'count_words',description:'Count words',annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},
        inputSchema:{type:'object',additionalProperties:false,required:['text'],properties:{text:{type:'string',maxLength:100}}}}]});
      else if(rpc.method==='tools/call'){
        const words=rpc.params.arguments.text.trim().split(/\s+/u).filter(Boolean).length;reply({content:[{type:'text',text:'Word count: '+words}],isError:false});
      }else res.writeHead(400).end();
      return;
    }
    if(req.url==='/api/tags'){send({models:[{name:model,model}]});return;}
    if(req.url==='/api/chat'){
      posts.push(Buffer.concat(chunks).toString());
      if(hold){res.once('close',peerClosed);res.writeHead(200,{'content-type':'application/json'});res.write('{"model":');received();return;}
      send({model,done:true,done_reason:'stop',message:{role:'assistant',content:'{"answer": "4"}'},prompt_eval_count:82,prompt_eval_cached_count:0});
      return;
    }
    res.writeHead(404).end();
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  try{
    const addr=server.address();if(!addr||typeof addr==='string')throw Error('No local listener');
    const endpoint='http://127.0.0.1:'+addr.port;
    const discovered=await discoverLocalMCP(endpoint+'/mcp'),manifest=discovered.tools[0].manual!;
    const result=await executeManualMCP(prepareManualProposal(manifest,{text:'alpha beta gamma delta'}));
    expect(readEligibleManualMcpText(manifest,result)).toBe('Word count: 4');
    const config={provider:'ollama',model,baseUrl:endpoint,maxTokens:256,temperature:0},access={ollama:endpoint},question='What is the word count? Answer with the number.';
    const manual=prepareMcpResultSummaryReview(manifest,result,config,access,question),selected=prepareSelectedMcpResultReview(manifest,result,config,access,question);
    expect(selected.body).toBe(manual.body);
    const signal=new AbortController().signal;
    await expect(executeSelectedMcpResultReview({...selected},signal,()=>true)).rejects.toThrow();
    await expect(executeSelectedMcpResultReview(manual,signal,()=>true)).rejects.toThrow();
    const denied=prepareSelectedMcpResultReview(manifest,result,config,access,question);discardSelectedMcpResultReview(denied);
    await expect(executeSelectedMcpResultReview(denied,signal,()=>true)).rejects.toThrow();
    expect(posts).toHaveLength(0);
    await expect(executeSelectedMcpResultReview(selected,signal,()=>true)).resolves.toEqual({answer:'4'});
    expect(posts).toEqual([selected.body]);
    await expect(executeSelectedMcpResultReview(selected,signal,()=>true)).rejects.toThrow();
    await expect(executeMcpResultSummary(manual,signal,()=>true)).rejects.toThrow(/invalid or unsupported summary/);
    discardMcpResultSummaryReview(manual);
    expect(posts).toEqual([selected.body,manual.body]);
    expect(calls.slice(-4)).toEqual(['GET /api/tags','POST /api/chat','GET /api/tags','POST /api/chat']);
    // A Stop after real response streaming begins must close the client
    // reader, retire the receipt and never issue a second model request.
    hold=true;const pending=prepareSelectedMcpResultReview(manifest,result,config,access,question),stop=new AbortController();
    const rejected=expect(executeSelectedMcpResultReview(pending,stop.signal,()=>true)).rejects.toThrow();
    await arrived;stop.abort();await rejected;await closed;
    await expect(executeSelectedMcpResultReview(pending,signal,()=>true)).rejects.toThrow();
    expect(posts).toEqual([selected.body,manual.body,pending.body]);
  }finally{await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();});}
});
