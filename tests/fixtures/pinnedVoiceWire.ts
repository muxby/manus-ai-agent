// Isolated test-only wire verifier. Playwright CDP may omit multipart Blob
// bytes from postDataEntries, so inspect actual HTTP at the fixed product
// endpoint, not protocol-derived request.postDataBuffer(). Forward the exact
// verified body to the single owned real Whisper subprocess; response bytes
// are those returned by Whisper, never manufactured or substituted.
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { type AddressInfo } from 'node:net';
import { APP_ORIGIN, WHISPER_BACKEND_PORT, requireVoice, pcmFrames, sha256 } from './pinnedVoiceAcceptance';
import { markVoiceStage, type VoiceStage } from './pinnedVoiceDiagnostics';
import { comparePinnedWireSignal,type SignalFacts } from './pinnedVoiceRecognitionDiagnostic';

type Kind='health'|'inference';
type WireStage='wire-header'|'wire-body'|'wire-multipart'|'wire-fields'|'wire-pcm'|'backend-forward'|'backend-response';
const MAX_BODY=1_024_000;
function oneHeader(req:IncomingMessage,name:string):string|undefined{
  const values:string[]=[];
  for(let i=0;i<req.rawHeaders.length;i+=2){
    if(req.rawHeaders[i].toLowerCase()===name)values.push(req.rawHeaders[i+1]);
  }
  requireVoice(values.length<=1,'single wire header');
  return values[0];
}
export async function validateWireMultipart(body:Buffer,contentType:string,stage:(step:WireStage)=>void=()=>{},observePcm?:(bytes:Uint8Array)=>void):Promise<number>{
  stage('wire-multipart');
  requireVoice(body.length>0&&body.length<=MAX_BODY&&contentType.startsWith('multipart/form-data;'),'bounded real multipart');
  const form=await new Response(Uint8Array.from(body),{headers:{'content-type':contentType}}).formData();
  stage('wire-fields');
  const file=form.get('file');
  requireVoice([...form.keys()].sort().join(',')==='file,response_format'&&form.get('response_format')==='json'
    &&file&&typeof file!=='string'&&file.name==='dictation.wav'&&file.type==='audio/wav','exact approved WAV multipart');
  stage('wire-pcm');
  const pcm=new Uint8Array(await file.arrayBuffer());
  const frames=pcmFrames(pcm);
  requireVoice(frames>=160000&&frames<=224000,'full one-pass recording duration');
  // Diagnostic observer never changes the actual wire buffer or strict frame gate.
  if(observePcm)try{observePcm(pcm);}catch{/* no diagnostic is preferable to raw data */}
  return frames;
}
async function boundedBody(message:IncomingMessage,limit:number):Promise<Buffer>{
  const chunks:Buffer[]=[];let total=0;
  for await(const piece of message){
    const value=Buffer.isBuffer(piece)?piece:Buffer.from(piece);
    total+=value.length;requireVoice(total<=limit,'bounded on-wire stream');
    chunks.push(value);
  }
  requireVoice(message.complete,'complete actual HTTP message');
  const contentLength=oneHeader(message,'content-length');
  requireVoice(contentLength===undefined||(/^(0|[1-9][0-9]*)$/.test(contentLength)&&Number(contentLength)===total),'wire length matches bytes');
  return Buffer.concat(chunks,total);
}
function kindOf(req:IncomingMessage):Kind|undefined {
  if(req.method==='GET'&&req.url==='/health')return 'health';
  if(req.method==='POST'&&req.url==='/inference')return 'inference';
  return undefined;
}
function forwardBody(kind:Kind,body:Buffer,contentType:string|undefined,ownedBackend:()=>boolean):
    Promise<{status:number;headers:Record<string,string>;body:Buffer}> {
  requireVoice(ownedBackend(),'owned real backend before wire dispatch');
  return new Promise((resolve,reject)=>{
    const headers:Record<string,string>={origin:APP_ORIGIN,'content-length':String(body.length),connection:'close'};
    if(contentType!==undefined)headers['content-type']=contentType;
    // Only hop headers change. Exact original HTTP body Buffer, method and
    // path are preserved; no provider key, cookies, credentials or redirects.
    const outgoing=httpRequest({hostname:'127.0.0.1',port:WHISPER_BACKEND_PORT,path:kind==='health'?'/health':'/inference',
      method:kind==='health'?'GET':'POST',headers,agent:false},async upstream=>{
      try{
        const limit=kind==='health'?1024:32768;
        const actual=await boundedBody(upstream,limit);
        requireVoice(ownedBackend()&&typeof upstream.statusCode==='number'
          &&upstream.statusCode>=200&&upstream.statusCode<=599,'owned bounded real response');
        const pass:Record<string,string>={};
        // Copy actual upstream content type and CORS headers; don't synthesize
        // successful response/status or credentials. No compressed response
        // substitution and no redirect following.
        for(const name of ['content-type','access-control-allow-origin','access-control-allow-headers','access-control-allow-methods','vary','cache-control']){
          const value=oneHeader(upstream,name);if(value!==undefined)pass[name]=value;
        }
        requireVoice(oneHeader(upstream,'content-encoding')===undefined,'unmodified real response bytes');
        pass['content-length']=String(actual.length);
        resolve({status:upstream.statusCode,headers:pass,body:actual});
      }catch(error){upstream.destroy();reject(error);}
    });
    outgoing.once('error',reject);
    outgoing.setTimeout(90_000,()=>outgoing.destroy(Error('Bounded real backend timeout.')));
    outgoing.end(body);
  });
}
export type WireReceiver={
  arm(kind:Kind):void;
  calls:()=>string[];
  responseHash:()=>string|undefined;
  frames:()=>number;
  signalFacts:()=>SignalFacts|undefined;
  unexpected:()=>number;
  close:()=>Promise<void>;
};
export async function startWireReceiver(ownedBackend:()=>boolean,ownedReceiver:()=>boolean,referenceWav?:Uint8Array):Promise<WireReceiver>{
  let expected:Kind|undefined, busy=false, bad=0, frames=0, resultHash:string|undefined;
  let healthCount=0,inferenceCount=0,signalFacts:SignalFacts|undefined;
  const calls:string[]=[];
  function fail(res:ServerResponse,stage:VoiceStage){
    bad++;
    markVoiceStage(stage,true);
    // A refusal is never a substitute recognition. No raw error body/log.
    if(!res.headersSent)res.writeHead(500,{'content-length':'0','connection':'close'});
    res.end();
  }
  const server:Server=createServer({maxHeaderSize:16*1024,requestTimeout:20_000,headersTimeout:10_000},async(req,res)=>{
    let step:WireStage='wire-header', admitted=false;
    const update=(next:WireStage)=>{step=next;markVoiceStage(next);};
    try{
      update('wire-header');
      const kind=kindOf(req);
      requireVoice(kind!==undefined&&kind===expected&&!busy&&bad===0&&ownedReceiver()&&ownedBackend(),'exact armed wire request');
      expected=undefined;busy=true;admitted=true;
      requireVoice(req.socket.remoteAddress==='127.0.0.1'&&oneHeader(req,'host')==='127.0.0.1:8178'
        &&oneHeader(req,'origin')===APP_ORIGIN&&oneHeader(req,'authorization')===undefined
        &&oneHeader(req,'cookie')===undefined,'exact local browser wire peer');
      const mime=oneHeader(req,'content-type');
      update('wire-body');const body=await boundedBody(req,kind==='inference'?MAX_BODY:0);
      if(kind==='inference'){
        requireVoice(inferenceCount===0&&healthCount===1&&typeof mime==='string','single approved recognition request');
        frames=await validateWireMultipart(body,mime,update,referenceWav?pcm=>{signalFacts=comparePinnedWireSignal(referenceWav,pcm);}:undefined);
        inferenceCount++;
      }else{
        requireVoice(body.length===0&&healthCount<2,'bounded explicit health only');
        healthCount++;
      }
      calls.push(kind==='health'?'GET /health':'POST /inference');
      update('backend-forward');
      requireVoice(ownedReceiver(),'owned receiver before forwarding');
      const actual=await forwardBody(kind,body,mime,ownedBackend);
      update('backend-response');
      requireVoice(ownedReceiver()&&ownedBackend(),'owned real response return');
      if(kind==='inference')resultHash=sha256(actual.body);
      // Underlying response as received; no replacement transcript or status.
      busy=false;
      res.writeHead(actual.status,actual.headers);res.end(actual.body);
    }catch{
      if(admitted)busy=false;
      fail(res,step==='wire-header'?'wire-request-refused':step);
      req.resume();
    }
  });
  server.on('clientError',(_error,socket)=>{bad++;markVoiceStage('wire-request-refused',true);socket.destroy();});
  await new Promise<void>((resolve,reject)=>{
    server.once('error',reject);server.listen({host:'127.0.0.1',port:8178,exclusive:true},resolve);
  });
  try{
    const address=server.address() as AddressInfo|null;
    requireVoice(address?.address==='127.0.0.1'&&address.port===8178&&ownedReceiver()&&ownedBackend(),'owned exact verification listener');
  }catch(error){server.closeAllConnections();server.close();throw error;}
  return {
    arm(kind) {
      requireVoice(!busy&&expected===undefined&&bad===0&&ownedReceiver()&&ownedBackend(),'one live explicit wire approval');
      requireVoice(kind==='health'?healthCount<2:healthCount===1&&inferenceCount===0,'ordered explicit wire approval');
      expected=kind;
    },
    calls:()=>[...calls],responseHash:()=>resultHash,frames:()=>frames,signalFacts:()=>signalFacts&&({...signalFacts}),unexpected:()=>bad,
    async close(){
      expected=undefined;
      const closed=new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
      server.closeAllConnections();await closed;
    }
  };
}
