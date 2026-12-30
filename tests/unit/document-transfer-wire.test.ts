import {it,expect} from 'vitest';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {SelectedDocumentReader} from '../../src/tools/browser/SelectedDocumentReader';
import {discardDocumentTransfer,executeDocumentTransfer,prepareDocumentTransfer} from '../../src/tools/browser/DocumentInterpretation';
import {mcpSuggestionPrimary} from '../../src/agent-core/mcp/manualMcpModelSuggestion';
it('actual sockets: only a real document prefix can reach the exact approved local interpretation POST, with no URL/history/tools',async()=>{
  const requests:string[]=[],posts:string[]=[],source='Untrusted page words. '.repeat(90);
  let badTag=false;
  const server=createServer(async(req,res)=>{
    requests.push(req.method+' '+req.url);
    if(req.headers.authorization||req.headers.cookie||req.headers.referer){res.writeHead(403).end();return;}
    if(req.url==='/browser-reader/getting-started.txt'){res.writeHead(200,{'content-type':'text/plain'}).end(source);return;}
    if(req.url==='/api/tags'){res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({models:[{name:'fixture:local',model:'fixture:local',...(badTag?{remote_host:'not-local.invalid'}:{})}]}));return;}
    if(req.url==='/api/chat'){const parts:Buffer[]=[];for await(const p of req)parts.push(p);
      posts.push(Buffer.concat(parts).toString());res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({model:'fixture:local',done:true,message:{role:'assistant',content:JSON.stringify({answer:'Fixture summary.'})}}));return;}
    res.writeHead(404).end();
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  try{
    const address=server.address();if(!address||typeof address==='string')throw Error('No port');
    const endpoint='http://127.0.0.1:'+address.port,settings={provider:'ollama',model:'fixture:local',baseUrl:endpoint,maxTokens:128},access={ollama:endpoint};
    const expected=mcpSuggestionPrimary(settings,access),reader=new SelectedDocumentReader(()=>endpoint,()=>true);
    const evidence=await reader.read(reader.prepare({kind:'bundled',id:'getting-started'}));
    const prepare=()=>prepareDocumentTransfer(evidence,'What is this?',settings,access,expected);
    const review=prepare();expect(review.truncated).toBe(true);expect(new TextEncoder().encode(review.excerpt).length).toBe(1536);
    expect(requests).toEqual(['GET /browser-reader/getting-started.txt']);
    const signal=new AbortController().signal;
    await expect(executeDocumentTransfer({...review},signal,()=>true)).rejects.toThrow();
    const denied=prepare();discardDocumentTransfer(denied);await expect(executeDocumentTransfer(denied,signal,()=>true)).rejects.toThrow();
    expect(requests).toHaveLength(1);
    expect(await executeDocumentTransfer(review,signal,()=>true)).toBe('Fixture summary.');
    expect(requests).toEqual(['GET /browser-reader/getting-started.txt','GET /api/tags','POST /api/chat']);
    expect(posts).toEqual([review.body]);const sent=JSON.parse(posts[0]);
    expect(sent.messages).toHaveLength(2);expect(JSON.parse(sent.messages[1].content)).toEqual({question:review.question,untrustedExcerpt:review.excerpt});
    expect(sent.tools).toBeUndefined();expect(posts[0]).not.toContain(evidence.source);
    await expect(executeDocumentTransfer(review,signal,()=>true)).rejects.toThrow();
    badTag=true;await expect(executeDocumentTransfer(prepare(),signal,()=>true)).rejects.toThrow();
    expect(requests.at(-1)).toBe('GET /api/tags');expect(posts).toHaveLength(1);
  }finally{await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();});}
});
