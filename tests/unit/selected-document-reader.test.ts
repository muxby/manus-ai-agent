import {createServer} from 'node:http';
import {once} from 'node:events';
import {afterEach,describe,it,expect} from 'vitest';
import {SelectedDocumentReader,selectedDocument,maxDocumentBytes} from '../../src/tools/browser/SelectedDocumentReader';
const coord={kind:'bundled',id:'getting-started'} as const;
const teardown:(()=>Promise<void>)[]=[];
afterEach(async()=>{while(teardown.length)await teardown.pop()!();});
async function fixture(mode:'text'|'redirect'|'html'|'over'|'pending'='text'){
  const requests:{path:string;cookie?:string;authorization?:string;referer?:string}[]=[];
  let arrive!:()=>void,disconnected!:()=>void;
  const arrival=new Promise<void>(r=>{arrive=r;}),closed=new Promise<void>(r=>{disconnected=r;});
  const http=createServer((req,res)=>{
    requests.push({path:req.url!,cookie:req.headers.cookie,authorization:req.headers.authorization,referer:req.headers.referer});arrive();
    if(mode==='redirect')return void res.writeHead(302,{location:'/elsewhere'}).end();
    if(mode==='pending'){res.once('close',disconnected);return;}
    res.writeHead(200,{'content-type':mode==='html'?'text/html':'text/plain;charset=utf-8'});
    res.end(mode==='over'?'x'.repeat(maxDocumentBytes+1):'fixture\r\n<script>untrusted</script>');
  });
  http.listen(0,'127.0.0.1');await once(http,'listening');
  teardown.push(()=>new Promise<void>(r=>{http.close(()=>r());http.closeAllConnections();}));
  const addr=http.address();if(!addr||typeof addr==='string')throw Error('No local fixture');
  const base='http://127.0.0.1:'+addr.port+'/';
  return {base,requests,arrival,closed};
}
describe('bounded document reader with actual OS HTTP fixtures',()=>{
  it('does no I/O until exact approval, transmits no credentials and returns text with an exact source receipt',async()=>{
    const f=await fixture(),r=new SelectedDocumentReader(()=>f.base,()=>true);
    const q=r.prepare(coord);expect(f.requests).toEqual([]);
    await expect(r.read({...q})).rejects.toThrow(/current/);
    const result=await r.read(q);expect(result).toEqual({source:q.url,bytes:35,text:'fixture\n<script>untrusted</script>'});
    expect(f.requests).toEqual([{path:'/browser-reader/getting-started.txt',cookie:undefined,authorization:undefined,referer:undefined}]);
    await expect(r.read(q)).rejects.toThrow(/current/);
  });
  it('rejects arbitrary addresses, unsupported sources, extra path and noncanonical RFC numbers before any request',()=>{
    for(const number of ['0','08259','12/3','8259?x','https://example.test/'])expect(()=>selectedDocument({kind:'rfc',number},'about:blank')).toThrow();
    expect(()=>selectedDocument({kind:'bundled',id:'../elsewhere' as never},'https://app.test')).toThrow();
    expect(selectedDocument({kind:'rfc',number:'8259'},'about:blank').url).toBe('https://www.rfc-editor.org/rfc/rfc8259.txt');
  });
  it.each(['redirect','html','over'] as const)('rejects %s and never follows up',async mode=>{
    const f=await fixture(mode),r=new SelectedDocumentReader(()=>f.base,()=>true);
    await expect(r.read(r.prepare(coord))).rejects.toThrow();
    expect(f.requests.map(q=>q.path)).toEqual(['/browser-reader/getting-started.txt']);
  });
  it('denial performs no GET; Stop after dispatch actually closes the client connection and never returns data',async()=>{
    const f=await fixture('pending'),r=new SelectedDocumentReader(()=>f.base,()=>true),q=r.prepare(coord);
    r.cancel();await expect(r.read(q)).rejects.toThrow();expect(f.requests).toHaveLength(0);
    const pending=expect(r.read(r.prepare(coord))).rejects.toThrow(/canceled/);await f.arrival;
    r.cancel();await pending;await f.closed;expect(f.requests).toHaveLength(1);
  });
});
