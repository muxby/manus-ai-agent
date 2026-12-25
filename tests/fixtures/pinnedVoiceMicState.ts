// Fixed test-only interpretations of the product's deliberately safe UI
// messages. Unknown text is never emitted. No microphone/device enumeration.
import type { VoiceStage } from './pinnedVoiceDiagnostics';

export type WorkletObservation = {requested:boolean;served:boolean;httpRefused:boolean};
const fixed:Readonly<Record<string,VoiceStage>>={
  'Microphone access was blocked by a browser security restriction. Your draft is unchanged.':'mic-input-security-error',
  'This app window could not start microphone access in its current state. Your draft is unchanged.':'mic-input-invalid-state',
  'The browser rejected the microphone request. Check app microphone support, then try again. Your draft is unchanged.':'mic-input-type-error',
  'This browser or platform does not support the requested microphone capture. Your draft is unchanged.':'mic-input-not-supported',
  'The browser reported an unknown microphone request failure. Your draft is unchanged.':'mic-input-unknown-error',
  'The browser timed out requesting microphone access. Your draft is unchanged.':'mic-input-timeout',
  'Audio capture could not initialize the required 16 kHz audio context. Your draft is unchanged.':'mic-context-create-failed',
  'The audio context could not start. Check audio output availability, then try again. Your draft is unchanged.':'mic-context-resume-failed',
  'The microphone request failed before capture. Check microphone access, then try again. Your draft is unchanged.':'mic-input-request-failed',
  'The microphone track could not be initialized. Your draft is unchanged.':'mic-track-setup-failed',
  'The recording audio processor could not be loaded. Your draft is unchanged.':'mic-worklet-load-failed',
  'The recording audio graph could not start. Your draft is unchanged.':'mic-graph-connect-failed',
  'Microphone permission was denied. Your draft is unchanged.':'mic-permission-denied',
  'No compatible microphone is available. Check your input device.':'mic-no-compatible-device',
  'Could not start the microphone. Check whether it is in use, then try again.':'mic-not-readable',
  'Microphone disconnected or access ended. Recording discarded; your draft is unchanged.':'mic-track-ended',
  'Microphone setup took too long. Try recording again.':'mic-product-setup-timeout',
  'This device cannot capture the required 16 kHz audio.':'mic-sample-rate-unsupported',
  'The recording was too short. Try again.':'mic-recording-too-short',
  'No audible input was recorded. Check your microphone.':'mic-no-audible-input',
  'Microphone dictation requires a supported secure app window. This check does not access your microphone.':'mic-api-unavailable',
  'Microphone recording APIs are not available in this app window. This check does not access your microphone.':'mic-api-unavailable',
};
function phaseForUnknownFailure(worklet:WorkletObservation):VoiceStage {
  if(worklet.httpRefused&&!worklet.served)return 'mic-worklet-http-refused';
  if(worklet.served)return 'mic-generic-failure-worklet-served';
  if(worklet.requested)return 'mic-generic-failure-worklet-requested';
  return 'mic-generic-failure-before-worklet';
}
export function fixedMicAlert(text:string,worklet:WorkletObservation):VoiceStage {
  const known=Object.hasOwn(fixed,text)?fixed[text]:undefined;
  if(known)return known;
  if(text==='Microphone capture could not finish. Your draft is unchanged.')return phaseForUnknownFailure(worklet);
  return 'mic-other-alert';
}
export function micStateTimeout(waited:boolean,worklet:WorkletObservation):VoiceStage{
  if(worklet.httpRefused&&!worklet.served)return 'mic-worklet-http-refused';
  if(worklet.served)return 'mic-start-timeout-worklet-served';
  if(worklet.requested)return 'mic-start-timeout-worklet-requested';
  return waited?'mic-start-timeout-before-worklet':'mic-record-state-timeout';
}
