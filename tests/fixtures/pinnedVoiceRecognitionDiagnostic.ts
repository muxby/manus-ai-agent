// Failure-only fixed speech diagnostics. No raw text, waveform, recording,
// timestamps, filenames, or numerical signal features are ever emitted.
import { checkedRecognition,pcmFrames,requireVoice,SAMPLE_FRAMES,validatePinnedSample } from './pinnedVoiceAcceptance';

export type RecognitionFacts={json:boolean;text:boolean;safe:boolean;first:boolean;second:boolean;ordered:boolean;
  firstRepeated:boolean;secondRepeated:boolean;wordCount:'unavailable'|'low'|'in-range'|'high';strict:boolean};
export function recognitionFacts(body:Uint8Array):RecognitionFacts {
  const empty:RecognitionFacts={json:false,text:false,safe:false,first:false,second:false,ordered:false,
    firstRepeated:false,secondRepeated:false,wordCount:'unavailable',strict:false};
  if(body.length===0||body.length>32768)return empty;
  let value:unknown;try{value=JSON.parse(Buffer.from(body).toString('utf8'));}catch{return empty;}
  const found=typeof value==='object'&&value!==null&&typeof (value as {text?:unknown}).text==='string';
  const text=found?(value as {text:string}).text.trim():'';
  const safe=found&&text.length>0&&text.length<=8192&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(text);
  if(!safe)return {...empty,json:true,text:found};
  const normalized=' '+text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()+' ';
  const firstNeedle=' ask not what your country can do for you ',secondNeedle=' ask what you can do for your country ';
  const first=normalized.indexOf(firstNeedle),second=normalized.indexOf(secondNeedle);
  const count=normalized.trim().split(' ').length;
  let strict=false;try{checkedRecognition(value);strict=true;}catch{/* no raw error or transcript */}
  return {json:true,text:true,safe:true,first:first>=0,second:second>=0,
    ordered:first>=0&&normalized.indexOf(secondNeedle,first+firstNeedle.length-1)>first,
    firstRepeated:first>=0&&normalized.indexOf(firstNeedle,first+1)>=0,
    secondRepeated:second>=0&&normalized.indexOf(secondNeedle,second+1)>=0,
    wordCount:count<18?'low':count>32?'high':'in-range',strict};
}

export type SignalFacts={duration:'shorter'|'sample-plus-tail'|'longer';energy:'near-silent'|'low'|'audible';
  leadingSilence:'short'|'long'|'none-audible';trailingSilence:'short'|'long'|'none-audible';clipping:'low'|'high';
  envelope:'strong'|'moderate'|'weak';waveform:'strong'|'moderate'|'weak';
  alignment:'near-start'|'capture-leading'|'source-prefix-missing'|'uncertain';coverage:'near-complete'|'partial'|'low'|'unknown'};
const block=320;
function pcmData(wav:Uint8Array):Int16Array {
  const frames=pcmFrames(wav),b=Buffer.from(wav.buffer,wav.byteOffset,wav.byteLength);
  for(let offset=12;offset<b.length;){
    const size=b.readUInt32LE(offset+4),start=offset+8;
    if(b.toString('ascii',offset,offset+4)==='data'){
      const out=new Int16Array(frames);
      for(let i=0;i<frames;i++)out[i]=b.readInt16LE(start+2*i);
      return out;
    }
    offset=start+size+(size%2);
  }
  throw Error('Pinned PCM diagnostic missing data.');
}
function energy(rows:Int16Array):{rms:number;envelope:number[];clipped:number}{
  let total=0,clipped=0;const envelope:number[]=[];
  for(let offset=0;offset<rows.length;offset+=block){
    let power=0;const end=Math.min(rows.length,offset+block);
    for(let i=offset;i<end;i++){const v=rows[i];power+=v*v;if(Math.abs(v)>=32760)clipped++;}
    total+=power;envelope.push(Math.sqrt(power/(end-offset)));
  }
  return {rms:Math.sqrt(total/rows.length),envelope,clipped};
}
function correlate(a:ArrayLike<number>,b:ArrayLike<number>,lag:number,stride=1,absolute=false):{score:number;coverage:number}{
  const start=Math.max(0,-lag),end=Math.min(a.length,b.length-lag);
  const coverage=Math.max(0,end-start)/a.length;
  if(coverage<0.65)return {score:0,coverage};
  let n=0,x=0,y=0,xx=0,yy=0,xy=0;
  for(let i=start;i<end;i+=stride){const p=a[i],q=b[i+lag];n++;x+=p;y+=q;xx+=p*p;yy+=q*q;xy+=p*q;}
  const vx=xx-x*x/n,vy=yy-y*y/n;
  const raw=vx>0&&vy>0?(xy-x*y/n)/Math.sqrt(vx*vy):0;
  return {score:absolute?Math.abs(raw):raw,coverage};
}
function silence(envelope:number[],referenceRms:number,leading:boolean):SignalFacts['leadingSilence']{
  const threshold=Math.max(40,referenceRms*0.05);
  const i=leading?envelope.findIndex(x=>x>threshold):[...envelope].reverse().findIndex(x=>x>threshold);
  return i<0?'none-audible':i>=25?'long':'short';
}
// Pure bounded analysis on fixed-length signed PCM arrays. The public wrapper
// rechecks source hash/header and the real wire passes its independent PCM gate.
export function signalFacts(reference:Int16Array,captured:Int16Array):SignalFacts {
  requireVoice(reference.length===SAMPLE_FRAMES&&captured.length>=160000&&captured.length<=224000,'bounded diagnostic sample frames');
  const ref=energy(reference),cap=energy(captured);
  requireVoice(ref.rms>0,'audible pinned reference');
  const refEnv=ref.envelope.map(x=>Math.log1p(x)),capEnv=cap.envelope.map(x=>Math.log1p(x));
  // Search at most 301 20-ms offsets, then tightly refine waveform alignment
  // around the best envelope offset. Output only broad fixed classifications.
  let lag=0,best={score:-1,coverage:0};
  for(let offset=-150;offset<=150;offset++){
    const score=correlate(refEnv,capEnv,offset);
    if(score.score>best.score||(score.score===best.score&&score.coverage>best.coverage)){lag=offset;best=score;}
  }
  let waveLag=lag*block,wave={score:0,coverage:0};
  if(best.score>=0.35){
    const center=lag*block;
    for(let offset=center-480;offset<=center+480;offset+=4){
      const score=correlate(reference,captured,offset,32,true);
      if(score.score>wave.score){waveLag=offset;wave=score;}
    }
    const refine=waveLag;
    for(let offset=refine-3;offset<=refine+3;offset++){
      const score=correlate(reference,captured,offset,8,true);
      if(score.score>wave.score){waveLag=offset;wave=score;}
    }
  }
  const aligned=wave.score>=0.55||best.score>=0.60;
  const alignmentLag=wave.score>=0.55?waveLag:lag*block;
  const coverage=wave.score>=0.55?wave.coverage:best.coverage;
  return {duration:captured.length<reference.length-1600?'shorter':captured.length<=reference.length+32000?'sample-plus-tail':'longer',
    energy:cap.rms<ref.rms*0.01?'near-silent':cap.rms<ref.rms*0.10?'low':'audible',
    leadingSilence:silence(cap.envelope,ref.rms,true),trailingSilence:silence(cap.envelope,ref.rms,false),
    clipping:cap.clipped/captured.length>0.02?'high':'low',
    envelope:best.score>=0.80?'strong':best.score>=0.55?'moderate':'weak',
    waveform:wave.score>=0.80?'strong':wave.score>=0.55?'moderate':'weak',
    alignment:!aligned?'uncertain':Math.abs(alignmentLag)<=1600?'near-start':alignmentLag>0?'capture-leading':'source-prefix-missing',
    coverage:!aligned?'unknown':coverage>=0.95?'near-complete':coverage>=0.75?'partial':'low'};
}
export function comparePinnedWireSignal(reference:Uint8Array,captured:Uint8Array):SignalFacts {
  validatePinnedSample(reference);return signalFacts(pcmData(reference),pcmData(captured));
}
