// Pure fixed diagnostic mapping; no microphone, browser, model, audio or network.
import { expect,it } from 'vitest';
import { fixedMicAlert,micStateTimeout } from '../fixtures/pinnedVoiceMicState';
const before={requested:false,served:false,httpRefused:false};
const requested={requested:true,served:false,httpRefused:false};
const served={requested:true,served:true,httpRefused:false};
const refused={requested:true,served:false,httpRefused:true};
const generic='Microphone capture could not finish. Your draft is unchanged.';
it('maps exact existing safe product messages, not arbitrary device or transcript labels',()=>{
  const pairs=[
    ['Microphone access was blocked by a browser security restriction. Your draft is unchanged.','mic-input-security-error'],
    ['This app window could not start microphone access in its current state. Your draft is unchanged.','mic-input-invalid-state'],
    ['The browser rejected the microphone request. Check app microphone support, then try again. Your draft is unchanged.','mic-input-type-error'],
    ['This browser or platform does not support the requested microphone capture. Your draft is unchanged.','mic-input-not-supported'],
    ['The browser reported an unknown microphone request failure. Your draft is unchanged.','mic-input-unknown-error'],
    ['The browser timed out requesting microphone access. Your draft is unchanged.','mic-input-timeout'],
    ['Audio capture could not initialize the required 16 kHz audio context. Your draft is unchanged.','mic-context-create-failed'],
    ['The audio context could not start. Check audio output availability, then try again. Your draft is unchanged.','mic-context-resume-failed'],
    ['The microphone request failed before capture. Check microphone access, then try again. Your draft is unchanged.','mic-input-request-failed'],
    ['The microphone track could not be initialized. Your draft is unchanged.','mic-track-setup-failed'],
    ['The recording audio processor could not be loaded. Your draft is unchanged.','mic-worklet-load-failed'],
    ['The recording audio graph could not start. Your draft is unchanged.','mic-graph-connect-failed'],
    ['Microphone permission was denied. Your draft is unchanged.','mic-permission-denied'],
    ['No compatible microphone is available. Check your input device.','mic-no-compatible-device'],
    ['Could not start the microphone. Check whether it is in use, then try again.','mic-not-readable'],
    ['Microphone disconnected or access ended. Recording discarded; your draft is unchanged.','mic-track-ended'],
    ['Microphone setup took too long. Try recording again.','mic-product-setup-timeout'],
    ['This device cannot capture the required 16 kHz audio.','mic-sample-rate-unsupported'],
    ['The recording was too short. Try again.','mic-recording-too-short'],
    ['No audible input was recorded. Check your microphone.','mic-no-audible-input'],
  ];
  for(const [message,code] of pairs)expect(fixedMicAlert(message,before)).toBe(code);
  expect(fixedMicAlert('private unknown device name',before)).toBe('mic-other-alert');
  expect(fixedMicAlert('constructor',before)).toBe('mic-other-alert');
  expect(fixedMicAlert('Microphone setup took too long. Try recording again. unknown extra',before)).toBe('mic-other-alert');
});
it('distinguishes actual observed HTTP worklet status from unproven underlying cause',()=>{
  expect(fixedMicAlert(generic,before)).toBe('mic-generic-failure-before-worklet');
  expect(fixedMicAlert(generic,requested)).toBe('mic-generic-failure-worklet-requested');
  expect(fixedMicAlert(generic,served)).toBe('mic-generic-failure-worklet-served');
  expect(fixedMicAlert(generic,refused)).toBe('mic-worklet-http-refused');
  expect(micStateTimeout(false,before)).toBe('mic-record-state-timeout');
  expect(micStateTimeout(true,before)).toBe('mic-start-timeout-before-worklet');
  expect(micStateTimeout(true,requested)).toBe('mic-start-timeout-worklet-requested');
  expect(micStateTimeout(true,served)).toBe('mic-start-timeout-worklet-served');
  expect(micStateTimeout(true,refused)).toBe('mic-worklet-http-refused');
});
