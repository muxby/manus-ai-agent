// Pure fixed metadata/signal math. Inert numeric arrays only; no audio
// stream, speaker, microphone, browser, model or network.
import {expect,it} from 'vitest';
import { recognitionFacts,signalFacts } from '../fixtures/pinnedVoiceRecognitionDiagnostic';
import { fixedRecognitionDiagnostic } from '../fixtures/pinnedVoiceDiagnostics';
const exact='And so, my fellow Americans: ask not what your country can do for you; ask what you can do for your country.';
const bytes=(text:string)=>Buffer.from(JSON.stringify({text}));
it('projects only fixed per-anchor, ordering, duplicate and count facts without emitting words',()=>{
 const valid=recognitionFacts(bytes(exact));expect(valid).toEqual({json:true,text:true,safe:true,first:true,second:true,ordered:true,firstRepeated:false,secondRepeated:false,wordCount:'in-range',strict:true});
 const short=recognitionFacts(bytes('ask not what your country can do for you ask what you can do for your country'));
 expect(short).toMatchObject({first:true,second:true,ordered:true,wordCount:'low',strict:false});
 expect(recognitionFacts(bytes(exact+' '+exact))).toMatchObject({firstRepeated:true,secondRepeated:true,wordCount:'high',strict:false});
 expect(recognitionFacts(bytes('ask what you can do for your country ask not what your country can do for you'))).toMatchObject({first:true,second:true,ordered:false,strict:false});
 expect(recognitionFacts(bytes('PRIVATE-CANARY'))).toMatchObject({first:false,second:false,strict:false});
 expect(recognitionFacts(Buffer.from('{invalid'))).toMatchObject({json:false,text:false,safe:false,strict:false});
 expect(recognitionFacts(bytes('\u0000PRIVATE-CANARY'))).toMatchObject({json:true,text:true,safe:false,strict:false});
 const report=fixedRecognitionDiagnostic(short,undefined,{state:'ran',recognition:valid});
 expect(report).toMatchObject({primary:{strict:false},baseline:{state:'ran',recognition:{strict:true}}});
 expect(JSON.stringify(report)).not.toContain('ask not');expect(JSON.stringify(report)).not.toContain('PRIVATE-CANARY');
 expect(()=>fixedRecognitionDiagnostic(valid,undefined,{state:'not-run',recognition:null})).toThrow();
});
function inertPattern():Int16Array{
 const a=new Int16Array(176000);let state=0x12ac5e7;
 for(let i=0;i<a.length;i++){
  state=(Math.imul(state,1664525)+1013904223)>>>0;
  const amp=500+((Math.floor(i/320)*131)%10900);
  a[i]=Math.round(((state>>>16)/32768-1)*amp);
 }
 return a;
}
it('distinguishes exact source alignment, gain and leading/tail silence using only categories',()=>{
 const source=inertPattern(),captured=new Int16Array(192000);
 for(let i=0;i<source.length;i++)captured[i+8000]=Math.round(source[i]*0.5);
 const result=signalFacts(source,captured);
 expect(result).toMatchObject({duration:'sample-plus-tail',energy:'audible',envelope:'strong',waveform:'strong',alignment:'capture-leading',coverage:'near-complete',clipping:'low'});
 expect(signalFacts(source,source)).toMatchObject({waveform:'strong',alignment:'near-start',coverage:'near-complete'});
});
it('distinguishes source-prefix truncation and near-silent input without treating diagnostics as acceptance',()=>{
 const source=inertPattern(),truncated=new Int16Array(176000);truncated.set(source.subarray(16000));
 expect(signalFacts(source,truncated)).toMatchObject({waveform:'strong',alignment:'source-prefix-missing',coverage:'partial'});
 const quiet=signalFacts(source,new Int16Array(176000));expect(quiet).toMatchObject({energy:'near-silent',leadingSilence:'none-audible',trailingSilence:'none-audible',envelope:'weak',waveform:'weak',alignment:'uncertain',coverage:'unknown'});
 expect(()=>signalFacts(source,new Int16Array(4))).toThrow();
});
