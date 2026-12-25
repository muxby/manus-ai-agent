// Test-only contract for one licensed, public-domain, nonmusical speech sample.
// No audio generation, provider credentials, or microphone access occurs here.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

export const WHISPER_SOURCE = '96ec4d9823e9d0211944172da35f9f29134af990';
export const MODEL_SHA256 = 'c77c5766f1cef09b6b7d47f21b546cbddd4157886b3b5d6d4f709e91e66c7c2b';
export const SAMPLE_SHA256 = '59dfb9a4acb36fe2a2affc14bacbee2920ff435cb13cc314a08c13f66ba7860e';
export const SAMPLE_BYTES = 352078, SAMPLE_FRAMES = 176000;
export const APP_ORIGIN = 'http://127.0.0.1:3000', WHISPER_ORIGIN = 'http://127.0.0.1:8178';
export const WHISPER_BACKEND_PORT = 8179, WHISPER_BACKEND_ORIGIN = 'http://127.0.0.1:8179';
export const DRAFT_PREFIX = 'Typed first.';
export const ENABLED = 'MANUS_WHISPER_PINNED_LIVE';

const refusal = (label:string):never => { throw Error('Pinned local voice acceptance refused: '+label); };
export function requireVoice(condition:unknown,label:string): asserts condition {
  if (!condition) refusal(label);
}
export const sha256 = (bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');

// Parse RIFF chunks (the historical WAV has metadata in addition to fmt/data).
// Never infer a sample rate/length from a filename or content type.
export function pcmFrames(wav:Uint8Array):number {
  const b=Buffer.from(wav.buffer,wav.byteOffset,wav.byteLength);
  requireVoice(b.length>=44&&b.length<=960128,'bounded RIFF size');
  requireVoice(b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WAVE'
    &&b.readUInt32LE(4)+8===b.length,'RIFF header');
  let offset=12,fmt=false,frames:number|undefined;
  while(offset<b.length){
    requireVoice(offset+8<=b.length,'complete RIFF chunk');
    const id=b.toString('ascii',offset,offset+4),size=b.readUInt32LE(offset+4),start=offset+8;
    const end=start+size,next=end+(size%2);
    requireVoice(end<=b.length&&next<=b.length,'bounded RIFF chunk');
    if(id==='fmt '){
      requireVoice(!fmt&&size>=16&&b.readUInt16LE(start)===1&&b.readUInt16LE(start+2)===1
        &&b.readUInt32LE(start+4)===16000&&b.readUInt32LE(start+8)===32000
        &&b.readUInt16LE(start+12)===2&&b.readUInt16LE(start+14)===16,'mono PCM16/16kHz');
      fmt=true;
    }else if(id==='data'){
      requireVoice(fmt&&frames===undefined&&size>0&&size%2===0&&size<=960000,'single bounded PCM payload');
      frames=size/2;
    }
    offset=next;
  }
  requireVoice(offset===b.length&&fmt&&frames!==undefined,'complete PCM structure');
  return frames;
}
export function validatePinnedSample(bytes:Uint8Array):void {
  requireVoice(bytes.length===SAMPLE_BYTES&&sha256(bytes)===SAMPLE_SHA256,'historical sample identity');
  requireVoice(pcmFrames(bytes)===SAMPLE_FRAMES,'11-second sample frame count');
}
export function verifyFile(path:string|undefined,hash:string,maxBytes:number,label:string):string {
  requireVoice(path&&isAbsolute(path)&&resolve(path)===path&&/^[0-9a-f]{64}$/.test(hash),label+' absolute path and SHA256');
  try {
    const info=lstatSync(path);
    requireVoice(info.isFile()&&!info.isSymbolicLink()&&realpathSync(path)===path&&info.size>0&&info.size<=maxBytes,label+' regular bounded file');
    const bytes=readFileSync(path);
    requireVoice(bytes.length===info.size&&sha256(bytes)===hash,label+' exact bytes');
    return path;
  }catch{return refusal(label+' file identity or access');}
}
export function verifyLoopbackNamespace(netDevices:string):void {
  const lines=netDevices.split('\n').slice(2).filter(line=>line.trim());
  const names=lines.map(line=>line.split(':',1)[0].trim());
  requireVoice(names.length===1&&names[0]==='lo','isolated Linux loopback-only network namespace');
}
export function verifyNoCredentialEnvironment(names:readonly string[]):void {
  // Names only: never access credential values. Use a clean env for the
  // temporary app and browser, not a signed-in desktop/CI account environment.
  requireVoice(!names.some(name=>/(^|_)(API_?KEY|TOKEN|PASSWORD|SECRET|CREDENTIALS?|ACCESS_?KEY)(_|$)/i.test(name)),'no credential-bearing environment names');
}
export type PinnedInputs={sample:string;model:string;server:string;serverHash:string};
// The pinned v1.9.6 server.cpp has no_context=true by default, but
// its argument parser does NOT accept -nc despite the README listing it.
export function whisperServerArgs(inputs:PinnedInputs,publicDir:string):string[] {
  requireVoice(isAbsolute(inputs.model)&&isAbsolute(publicDir),'owned server model/public paths');
  return ['-m',inputs.model,'--host','127.0.0.1','--port',String(WHISPER_BACKEND_PORT),'-t','2','-ng','--public',publicDir];
}
export function loadPinnedInputs(env:NodeJS.ProcessEnv=process.env):PinnedInputs {
  requireVoice(env[ENABLED]==='1'&&process.platform==='linux','explicit Linux opt-in only');
  verifyNoCredentialEnvironment(Object.keys(env));
  verifyLoopbackNamespace(readFileSync('/proc/self/net/dev','utf8'));
  requireVoice(env.MANUS_WHISPER_SERVER_SOURCE===WHISPER_SOURCE,'reviewed v1.9.6 source build');
  const sample=verifyFile(env.MANUS_WHISPER_SAMPLE,SAMPLE_SHA256,SAMPLE_BYTES,'speech sample');
  validatePinnedSample(readFileSync(sample));
  const model=verifyFile(env.MANUS_WHISPER_MODEL,MODEL_SHA256,34*1024*1024,'tiny.en Q5 model');
  const serverHash=env.MANUS_WHISPER_SERVER_SHA256??'';
  const server=verifyFile(env.MANUS_WHISPER_SERVER,serverHash,128*1024*1024,'reviewed server executable');
  return {sample,model,server,serverHash};
}
const DEVICE_FLAG='--use-fake-device-for-media-stream';
const FILE_FLAG='--use-file-for-fake-audio-capture';
// Chromium 147's headless WebContentsDelegate returns NOT_SUPPORTED for
// the normal media permission UI. Its documented test-only device flag
// selects FakeMediaStreamUIProxy, restricted to camera/microphone (no
// screen/tab capture). Never add this to product launch/default browser.
const HEADLESS_DEVICE_UI_FLAG='--auto-accept-camera-and-microphone-capture';
export function fakeMicFlags(sample:string):string[]{
  requireVoice(isAbsolute(sample)&&!sample.includes('%'),'exact fake input path');
  return [DEVICE_FLAG,FILE_FLAG+'='+sample+'%noloop',HEADLESS_DEVICE_UI_FLAG];
}
export function exactFakeMicFlags(flags:string[],sample:string):void {
  const expected=fakeMicFlags(sample);
  // Chromium POSIX 147 accepts both -- and - as switch prefixes, trims
  // argument whitespace and stops switch parsing at --. Count all relevant
  // spellings for collision/refusal while requiring the three exact tokens.
  requireVoice(Array.isArray(flags)&&flags.every(x=>typeof x==='string')&&
    !flags.some(x=>x.trim()==='--'),'no malformed or terminated CDP switch list');
  const comparable=flags.map(raw=>{
    const arg=raw.trim();
    return arg.startsWith('--')?arg:arg.startsWith('-')?'-'+arg:arg;
  });
  requireVoice(expected.every(flag=>flags.filter(x=>x===flag).length===1)
    &&comparable.filter(x=>x.startsWith(FILE_FLAG)).length===1
    &&comparable.filter(x=>x.startsWith(DEVICE_FLAG)).length===1
    &&comparable.filter(x=>x.startsWith(HEADLESS_DEVICE_UI_FLAG)).length===1
    &&!comparable.some(x=>['--use-fake-ui-for-media-stream','--use-file-for-fake-video-capture',
      '--auto-select-desktop-capture-source','--auto-select-screen-capture-source','--auto-select-tab-capture-source-by-title',
      '--auto-select-window-capture-source-by-title','--enable-usermedia-screen-capturing',
      '--allow-http-screen-capture'].some(forbidden=>x.startsWith(forbidden))),
    'exact CDP fake-file/device and device-only headless permission flags');
}
const anchors=['ask not what your country can do for you','ask what you can do for your country'];
export function checkedRecognition(value:unknown):string {
  requireVoice(value&&typeof value==='object'&&typeof (value as {text?:unknown}).text==='string','real response text');
  const text=(value as {text:string}).text.trim();
  requireVoice(text.length>0&&text.length<=8192&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(text),'safe nonempty recognition');
  const normalized=' '+text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()+' ';
  const first=normalized.indexOf(' '+anchors[0]+' '),second=normalized.indexOf(' '+anchors[1]+' ',first+anchors[0].length+1);
  const count=normalized.trim().split(' ').length;
  requireVoice(first>=0&&second>first&&count>=18&&count<=32
    &&normalized.indexOf(' '+anchors[0]+' ',first+1)===-1
    &&normalized.indexOf(' '+anchors[1]+' ',second+1)===-1,'ordered speech anchors (no duplicate playback)');
  return text;
}
export function exactDraft(draft:unknown,recognized:string):boolean {
  return draft===DRAFT_PREFIX+' '+recognized;
}
export function voiceRequest(method:string,url:string):'app'|'health'|'inference'|'forbidden' {
  let parsed:URL;try{parsed=new URL(url)}catch{return 'forbidden'}
  if(parsed.username||parsed.password)return 'forbidden';
  if(parsed.origin===APP_ORIGIN&&['GET','HEAD'].includes(method))return 'app';
  if(parsed.origin!==WHISPER_ORIGIN||parsed.search||parsed.hash)return 'forbidden';
  if(parsed.pathname==='/health'&&method==='GET')return 'health';
  if(parsed.pathname==='/inference'&&method==='POST')return 'inference';
  return 'forbidden';
}
