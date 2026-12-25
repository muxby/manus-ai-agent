// Actual same-model baseline after a failed primary recognition only. The
// input is the exact pinned public-domain WAV, not captured/private data.
// No app request, no browser response modification, no draft/inference claim.
import { APP_ORIGIN,WHISPER_BACKEND_ORIGIN,validatePinnedSample,requireVoice,loadPinnedInputs } from './pinnedVoiceAcceptance';
import { recognitionFacts,type RecognitionFacts } from './pinnedVoiceRecognitionDiagnostic';
export type BaselineFacts={state:'not-run'|'failed'|'ran';recognition:RecognitionFacts|null};
export async function originalSampleBaseline(sample:Uint8Array,ownedBackend:()=>boolean):Promise<BaselineFacts>{
  try{
    // Independently refuse outside the explicit isolated Linux fixture;
    // recheck exact source/model/executable before any direct request.
    loadPinnedInputs();validatePinnedSample(sample);requireVoice(ownedBackend(),'owned same pinned recognition backend');
    const data=new FormData();data.append('file',new Blob([Uint8Array.from(sample)],{type:'audio/wav'}),'dictation.wav');data.append('response_format','json');
    const signal=AbortSignal.timeout(40_000);
    const response=await fetch(WHISPER_BACKEND_ORIGIN+'/inference',{method:'POST',body:data,signal,
      redirect:'error',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',headers:{origin:APP_ORIGIN}});
    requireVoice(response.ok&&response.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase()==='application/json'&&
      response.headers.get('content-encoding')===null&&ownedBackend(),'owned bounded baseline response');
    const reader=response.body?.getReader();requireVoice(reader,'bounded baseline response reader');
    const chunks:Uint8Array[]=[];let total=0;
    try{
      for(;;){signal.throwIfAborted();const part=await reader.read();if(part.done)break;
        total+=part.value.byteLength;requireVoice(total<=32768,'bounded baseline JSON');chunks.push(part.value);}
    }finally{void reader.cancel().catch(()=>{});reader.releaseLock();}
    requireVoice(total>0&&ownedBackend(),'exact baseline response complete');
    return {state:'ran',recognition:recognitionFacts(Buffer.concat(chunks,total))};
  }catch{return {state:'failed',recognition:null};}
}
