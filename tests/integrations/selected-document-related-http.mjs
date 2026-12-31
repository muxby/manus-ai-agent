// Actual credentialless loopback HTTP and local RFC grammar only; never fetch
// an external RFC. Node 24+: node --experimental-transform-types --test ...
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {SelectedDocumentReader,relatedDocumentChoices} from '../../src/tools/browser/SelectedDocumentReader.ts';
const start=Object.freeze({kind:'bundled',id:'getting-started'});
const second='/browser-reader/local-text-plugins.txt',first='/browser-reader/getting-started.txt';
async function fixture(t,mode='text'){
  const seen=[];let open=true,arrive,close;
  const arrival=new Promise(r=>{arrive=r}),closed=new Promise(r=>{close=r});
  const peer=createServer((req,res)=>{
    seen.push({path:req.url,method:req.method,cookie:req.headers.cookie??null,auth:req.headers.authorization??null,referer:req.headers.referer??null});
    if(req.url===first){res.writeHead(200,{'Content-Type':'text/plain'}).end('Untrusted: '+second+' https://evil.invalid/x '+second+' /browser-reader/../elsewhere.txt');return;}
    if(req.url!==second){res.writeHead(404).end();return;}
    arrive();if(mode==='hold'){res.once('close',close);return;}
    if(mode==='redirect'){res.writeHead(302,{Location:'/must-not-reach'}).end();return;}
    res.writeHead(200,{'Content-Type':mode==='html'?'text/html':'text/plain;charset=utf-8'}).end('Exact second text. '+first);
  });
  await new Promise((r,j)=>{peer.once('error',j);peer.listen(0,'127.0.0.1',r);});
  t.after(()=>new Promise(r=>{peer.close(r);peer.closeAllConnections();}));
  const base='http://127.0.0.1:'+peer.address().port;
  return{base,seen,arrival,closed,reader:new SelectedDocumentReader(()=>base,()=>open),retire(){open=false;}};
}
test('actual same-origin guide link is inert until fresh exact one-use address approval',async t=>{
  const f=await fixture(t),r=f.reader,q=r.prepare(start);assert.deepEqual(f.seen,[]);
  const e=await r.read(q),links=r.relatedLinks(e);assert.equal(links.length,1);assert.equal(links[0].target.url,f.base+second);
  assert.deepEqual(f.seen.map(x=>x.path),[first]);
  assert.throws(()=>r.prepareRelated({...e},links[0]));assert.throws(()=>r.prepareRelated(e,{...links[0]}));
  const other=new SelectedDocumentReader(()=>f.base,()=>true);assert.throws(()=>other.prepareRelated(e,links[0]));
  const q2=r.prepareRelated(e,links[0]);assert.equal(q2.url,f.base+second);assert.deepEqual(f.seen.map(x=>x.path),[first]);
  assert.equal(r.relatedLinks(e).length,0);assert.throws(()=>r.prepareRelated(e,links[0]));await assert.rejects(r.read({...q2}));
  const e2=await r.read(q2);assert.equal(e2.text,'Exact second text. '+first);
  assert.deepEqual(f.seen,[first,second].map(path=>({path,method:'GET',cookie:null,auth:null,referer:null})));
  await assert.rejects(r.read(q2));assert.equal(r.relatedLinks(e2).length,1);assert.equal(r.relatedLinks(e2)[0].target.url,f.base+first);
});
test('reset/owner retirement clears stale link capability before any second request',async t=>{
  const f=await fixture(t),r=f.reader,e=await r.read(r.prepare(start)),link=r.relatedLinks(e)[0];
  r.prepare(start);assert.throws(()=>r.prepareRelated(e,link));r.cancel();assert.equal(r.relatedLinks(e).length,0);
  const fresh=await r.read(r.prepare(start)),link2=r.relatedLinks(fresh)[0];f.retire();assert.throws(()=>r.prepareRelated(fresh,link2));
  assert.deepEqual(f.seen.map(x=>x.path),[first,first]);
});
for(const mode of ['redirect','html'])test(`second separately reviewed ${mode} is refused with no automatic followup`,async t=>{
  const f=await fixture(t,mode),r=f.reader,e=await r.read(r.prepare(start)),link=r.relatedLinks(e)[0];
  await assert.rejects(r.read(r.prepareRelated(e,link)));assert.deepEqual(f.seen.map(x=>x.path),[first,second]);
});
test('Stop closes actual second socket and prevents late receipt or third read',async t=>{
  const f=await fixture(t,'hold'),r=f.reader,e=await r.read(r.prepare(start));
  const p=r.read(r.prepareRelated(e,r.relatedLinks(e)[0]));await f.arrival;r.cancel();await assert.rejects(p);await f.closed;
  assert.equal(r.relatedLinks(e).length,0);assert.deepEqual(f.seen.map(x=>x.path),[first,second]);
});
test('canonical RFC grammar, max16 unique; only literal same-origin numeric .txt addresses, no actual external request',()=>{
  const src='https://www.rfc-editor.org/rfc/rfc8259.txt';
  const adversarial=['https://evil.invalid/rfc/rfc37.txt','https://www.rfc-editor.org.evil.invalid/rfc/rfc38.txt','http://www.rfc-editor.org/rfc/rfc39.txt','https://user@www.rfc-editor.org/rfc/rfc40.txt','/rfc/rfc041.txt','/rfc/rfc42.txt?q=1','/rfc/rfc43.txt#x','/rfc/a/../rfc44.txt','/rfc/rfc%34%35.txt','https://www.rfc-editor.org:443/rfc/rfc46.txt','https://evil.invalid/?go=/rfc/rfc47.txt','//www.rfc-editor.org/rfc/rfc48.txt','<a href="/rfc/rfc49.txt">','/rfc/rfc50.html',src];
  assert.deepEqual(relatedDocumentChoices(src,adversarial.join(' '),'http://127.0.0.1:7890'),[]);
  const links=relatedDocumentChoices(src,[...adversarial,'/rfc/rfc101.txt','https://www.rfc-editor.org/rfc/rfc101.txt',...Array.from({length:30},(_,i)=>`/rfc/rfc${102+i}.txt`)].join('\n'),'http://127.0.0.1:7890');
  assert.equal(links.length,16);assert.deepEqual(links.map(l=>l.target.url),Array.from({length:16},(_,i)=>`https://www.rfc-editor.org/rfc/rfc${101+i}.txt`));
  assert.deepEqual(relatedDocumentChoices('https://evil.invalid/rfc/rfc8259.txt','/rfc/rfc101.txt','http://127.0.0.1:7890'),[]);
});
test('bundled links cannot escape app origin or fixed two guide paths',()=>{
  const app='https://app.invalid',src=app+first;
  const text=[second,app+second,'/browser-reader/private.txt','/browser-reader/../local-text-plugins.txt','https://evil.invalid'+second,'https://app.invalid.evil.invalid'+second,second+'?x',second+'#y'].join(' ');
  const choice=relatedDocumentChoices(src,text,app+'/workspace');assert.equal(choice.length,1);assert.equal(choice[0].target.url,app+second);
  assert.deepEqual(relatedDocumentChoices(src,text,'https://another.invalid'),[]);
});
