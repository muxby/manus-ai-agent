// Pure fixed diagnostic routing/result filters only; no browser or microphone.
import { expect,it } from 'vitest';
import { directMicNeeded,fixedDirectMicResult } from '../fixtures/pinnedVoiceDirectMic';
import { DIRECT_MIC_RESULTS } from '../fixtures/pinnedVoiceDiagnostics';
import { fixedMicAlert } from '../fixtures/pinnedVoiceMicState';
import { VoiceCaptureSetupError,voiceRecordingProblem } from '../../src/agent-core/voice/stt';
it('failure-only direct probe is limited to actual input-related failure classes',()=>{
  for(const stage of ['mic-input-request-failed','mic-input-security-error','mic-input-invalid-state','mic-input-type-error','mic-input-not-supported','mic-input-unknown-error','mic-input-timeout','mic-permission-denied','mic-no-compatible-device','mic-not-readable'] as const)expect(directMicNeeded(stage)).toBe(true);
  for(const stage of ['mic-context-create-failed','mic-context-resume-failed','mic-track-setup-failed','mic-worklet-load-failed','mic-graph-connect-failed','first-record-duration','recognition-anchors','exact-draft','test-complete'] as const)expect(directMicNeeded(stage)).toBe(false);
});
it('direct probe projection admits only exact fixed labels and never arbitrary metadata',()=>{
  for(const code of DIRECT_MIC_RESULTS)expect(fixedDirectMicResult(code)).toBe(code);
  for(const bad of ['private device label','direct-mic-granted-and-stopped\nprivate',null,{},1])expect(fixedDirectMicResult(bad)).toBe('direct-mic-probe-failed');
});

it('actual product non-input stage messages do not trigger the independent input probe',()=>{
  const worklet={requested:false,served:false,httpRefused:false};
  for(const [stage,label] of [
    ['context-create','mic-context-create-failed'],['context-resume','mic-context-resume-failed'],
    ['track-setup','mic-track-setup-failed'],['worklet-load','mic-worklet-load-failed'],['graph-connect','mic-graph-connect-failed'],
  ] as const){
    const mapped=fixedMicAlert(voiceRecordingProblem(new VoiceCaptureSetupError(stage)),worklet);
    expect(mapped).toBe(label);expect(directMicNeeded(mapped)).toBe(false);
  }
});
