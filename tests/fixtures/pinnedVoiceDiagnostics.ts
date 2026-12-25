// Test-only fixed metadata in the isolated, owned scratch directory. Never
// write audio, recognized text, arbitrary error messages or browser traces.
import { constants, closeSync, fstatSync, ftruncateSync, lstatSync, openSync, realpathSync, writeSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { ENABLED, requireVoice } from './pinnedVoiceAcceptance';
import type { RecognitionFacts,SignalFacts } from './pinnedVoiceRecognitionDiagnostic';
import type { BaselineFacts } from './pinnedVoiceRecognitionBaseline';

export const VOICE_STAGES = [
  'config-input-validation','app-webserver-wait','browser-fixture-launch','fixture-identity-recheck','cdp-fake-media',
  'whisper-port-preflight','whisper-spawn','whisper-executable-identity','whisper-listener-identity','whisper-health-response',
  'wire-receiver-listener','app-navigation','onboarding-skip','composer-draft','dictation-panel','first-explicit-health',
  'first-record-start','first-record-duration','first-stop-review','explicit-transcribe','wire-header','wire-body',
  'wire-multipart','wire-fields','wire-pcm','backend-forward','backend-response','browser-response',
  'recognition-anchors','exact-draft','discard-panel','discard-health','discard-record-start','discard-action',
  'final-fixture-identity','cleanup','test-complete','browser-route-policy','wire-request-refused',
  'mic-api-preflight','mic-api-unavailable','mic-permission-denied','mic-document-hidden','mic-panel-closed',
  'mic-no-compatible-device','mic-not-readable','mic-track-ended','mic-product-setup-timeout','mic-sample-rate-unsupported',
  'mic-recording-too-short','mic-no-audible-input','mic-other-alert','mic-generic-failure-before-worklet',
  'mic-generic-failure-worklet-requested','mic-generic-failure-worklet-served','mic-worklet-http-refused',
  'mic-worklet-request','mic-worklet-response','mic-waiting-state','mic-start-timeout-before-worklet',
  'mic-start-timeout-worklet-requested','mic-start-timeout-worklet-served','mic-record-state-timeout',
  'first-record-await-state','discard-record-await-state',
  'mic-context-create-failed','mic-context-resume-failed','mic-input-request-failed','mic-track-setup-failed','mic-worklet-load-failed','mic-graph-connect-failed',
  'mic-input-security-error','mic-input-invalid-state','mic-input-type-error','mic-input-not-supported','mic-input-unknown-error','mic-input-timeout'
] as const;
export type VoiceStage = typeof VOICE_STAGES[number];
export const DIRECT_MIC_RESULTS = [
  'direct-mic-granted-and-stopped','direct-mic-no-live-track','direct-mic-track-stop-failed',
  'direct-mic-permission-denied','direct-mic-no-device','direct-mic-overconstrained','direct-mic-not-readable','direct-mic-aborted',
  'direct-mic-security-error','direct-mic-invalid-state','direct-mic-type-error','direct-mic-not-supported','direct-mic-unknown-error',
  'direct-mic-browser-timeout','direct-mic-other-error','direct-mic-probe-timeout','direct-mic-probe-failed','direct-mic-browser-cleanup-failed',
] as const;
export type DirectMicResult=typeof DIRECT_MIC_RESULTS[number];
export function markVoiceStage(stage:VoiceStage,failure=false):void {
  requireVoice(VOICE_STAGES.includes(stage),'fixed diagnostic stage');
  writeFixedMarker(failure?'manus-voice-test-failure':'manus-voice-test-stage',stage);
}
export function markDirectMicResult(result:DirectMicResult):void {
  requireVoice(DIRECT_MIC_RESULTS.includes(result),'fixed direct microphone diagnostic');
  writeFixedMarker('manus-voice-direct-result',result);
}
type FixedMarker='manus-voice-test-failure'|'manus-voice-test-stage'|'manus-voice-direct-result'|'manus-voice-recognition-diagnostic.json';
function writeFixedMarker(filename:Exclude<FixedMarker,'manus-voice-recognition-diagnostic.json'>,stage:string):void{
  writeOwnedMarker(filename,Buffer.from(stage+'\n','ascii'),128);
}
const pickRecognition=(facts:RecognitionFacts):RecognitionFacts=>({
  json:facts.json===true,text:facts.text===true,safe:facts.safe===true,first:facts.first===true,second:facts.second===true,
  ordered:facts.ordered===true,firstRepeated:facts.firstRepeated===true,secondRepeated:facts.secondRepeated===true,
  wordCount:['low','in-range','high'].includes(facts.wordCount)?facts.wordCount:'unavailable',strict:facts.strict===true,
});
function pickSignal(facts:SignalFacts|undefined):SignalFacts|null{
  if(!facts)return null;
  const values={
    duration:['shorter','sample-plus-tail','longer'],energy:['near-silent','low','audible'],
    leadingSilence:['short','long','none-audible'],trailingSilence:['short','long','none-audible'],clipping:['low','high'],
    envelope:['strong','moderate','weak'],waveform:['strong','moderate','weak'],
    alignment:['near-start','capture-leading','source-prefix-missing','uncertain'],coverage:['near-complete','partial','low','unknown'],
  } as const;
  const result:Record<string,string>={};
  for(const key of Object.keys(values) as (keyof SignalFacts)[]){const value=facts[key];
    if(!(values[key] as readonly string[]).includes(value))return null;result[key]=value;}
  return result as SignalFacts;
}
export function fixedRecognitionDiagnostic(primary:RecognitionFacts,signal:SignalFacts|undefined,baseline:BaselineFacts){
  const picked=pickRecognition(primary);
  requireVoice(!picked.strict,'failure-only recognition diagnostic');
  const state=baseline.state==='ran'&&baseline.recognition?'ran':baseline.state==='not-run'?'not-run':'failed';
  return {schema:1,primary:picked,signal:pickSignal(signal),baseline:{state,recognition:state==='ran'?pickRecognition(baseline.recognition!):null}} as const;
}
export function markRecognitionDiagnostic(primary:RecognitionFacts,signal:SignalFacts|undefined,baseline:BaselineFacts):void{
  const data=Buffer.from(JSON.stringify(fixedRecognitionDiagnostic(primary,signal,baseline))+'\n','ascii');
  writeOwnedMarker('manus-voice-recognition-diagnostic.json',data,2048);
}
function writeOwnedMarker(filename:FixedMarker,bytes:Buffer,limit:128|2048):void{
  requireVoice(bytes.length>0&&bytes.length<=limit,'bounded fixed diagnostic marker');
  requireVoice(process.env[ENABLED]==='1'&&process.platform==='linux'&&process.getuid!==undefined&&process.getuid()!==0,'isolated diagnostic opt-in');
  const root=tmpdir();
  requireVoice(isAbsolute(root)&&resolve(root)===root&&realpathSync(root)===root,'canonical diagnostic scratch');
  const d=lstatSync(root);
  requireVoice(d.isDirectory()&&!d.isSymbolicLink()&&d.uid===process.getuid()&&(d.mode&0o077)===0,'owned private diagnostic scratch');
  const path=join(root,filename);
  // Do not truncate until the nofollow regular inode and owner are checked.
  const fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_NOFOLLOW,0o600);
  try{
    const st=fstatSync(fd);
    requireVoice(st.isFile()&&st.nlink===1&&st.uid===process.getuid()&&(st.mode&0o077)===0&&st.size<=limit,'owned fixed diagnostic file');
    ftruncateSync(fd,0);requireVoice(writeSync(fd,bytes,0,bytes.length,0)===bytes.length,'complete fixed diagnostic');
  }finally{closeSync(fd);}
}
