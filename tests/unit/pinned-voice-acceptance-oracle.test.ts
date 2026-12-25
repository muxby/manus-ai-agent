// Pure metadata/oracle checks. No audio engine, inference, mic or browser.
import { describe,expect,it } from 'vitest';
import { pcmFrames,validatePinnedSample,verifyLoopbackNamespace,verifyNoCredentialEnvironment,sha256,verifyFile,checkedRecognition,
  exactDraft,fakeMicFlags,exactFakeMicFlags,voiceRequest,loadPinnedInputs,whisperServerArgs,APP_ORIGIN,WHISPER_ORIGIN } from '../fixtures/pinnedVoiceAcceptance';

const recognized='And so, my fellow Americans: ask not what your country can do for you; ask what you can do for your country.';
// Inert tiny binary header/one-word payload: tests byte arithmetic only; no
// clip/file, playable speech, oscillator, audio generation or device access.
function header():Buffer {
  const b=Buffer.alloc(46);
  b.write('RIFF',0);b.writeUInt32LE(38,4);b.write('WAVE',8);b.write('fmt ',12);b.writeUInt32LE(16,16);
  b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);
  b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(2,40);
  return b;
}

describe('pinned real-voice acceptance fail-closed fixture checks',()=>{
  it('decodes the bounded header and rejects structural/format mutations',()=>{
    expect(pcmFrames(header())).toBe(1);
    for(const change of [
      (b:Buffer)=>b.write('RIFX',0),b=>b.writeUInt32LE(0,4),b=>b.write('NOPE',8),
      b=>b.writeUInt16LE(3,20),b=>b.writeUInt16LE(2,22),b=>b.writeUInt32LE(48000,24),
      b=>b.writeUInt32LE(16000,28),b=>b.writeUInt16LE(4,32),b=>b.writeUInt16LE(8,34),
      b=>b.write('xxxx',36),b=>b.writeUInt32LE(0,40),b=>b.writeUInt32LE(1,40),b=>b.writeUInt32LE(1000,40)
    ]){const b=header();change(b);expect(()=>pcmFrames(b)).toThrow(/refused/);}
    expect(()=>pcmFrames(header().subarray(0,45))).toThrow();
    expect(()=>validatePinnedSample(header())).toThrow(/historical sample identity/);
    expect(()=>validatePinnedSample(Buffer.alloc(352078))).toThrow(/historical sample identity/);
    expect(sha256(Buffer.from('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('default opt-in remains off and file identity cannot be inferred from relative path or arbitrary digest',()=>{
    expect(()=>loadPinnedInputs({})).toThrow(/explicit Linux opt-in/);
    expect(()=>verifyFile('sample.wav','0'.repeat(64),100,'sample')).toThrow();
    expect(()=>verifyFile('/sample.wav','not-a-hash',100,'sample')).toThrow();
  });
  it('requires only loopback interfaces; empty, malformed or active network interface records fail closed',()=>{
    const pre='Inter-|   Receive | Transmit\n face | bytes | bytes\n';
    expect(()=>verifyLoopbackNamespace(pre+'    lo: 0 0\n')).not.toThrow();
    for(const row of ['', 'eth0: 0\n','lo: 0\neth0: 0\n','lo: 0\nlo: 0\n','lo0: 0\n'])
      expect(()=>verifyLoopbackNamespace(pre+row)).toThrow(/loopback-only/);
  });
  it('does not carry named credentials into the opt-in process environment',()=>{
    expect(()=>verifyNoCredentialEnvironment(['PATH','HOME','MANUS_WHISPER_MODEL','MANUS_WHISPER_SERVER_SHA256'])).not.toThrow();
    for(const name of ['OPENAI_API_KEY','GITHUB_TOKEN','HF_TOKEN','AWS_ACCESS_KEY_ID','MY_PASSWORD','MY_CLIENT_SECRET','GOOGLE_APPLICATION_CREDENTIALS'])expect(()=>verifyNoCredentialEnvironment(['PATH',name])).toThrow();
  });
  it('uses only arguments accepted by the exact v1.9.6 parser; no conversion or unsupported no-context flag',()=>{
    expect(whisperServerArgs({sample:'/fixture/jfk.wav',model:'/fixture/model.bin',server:'/fixture/whisper-server',serverHash:'a'.repeat(64)},'/fixture/public')).toEqual(['-m','/fixture/model.bin','--host','127.0.0.1','--port','8179','-t','2','-ng','--public','/fixture/public']);
  });
  it('requires exact fake-file/device and device-only headless permission flags, no broad fake UI',()=>{
    const path='/fixture/jfk.wav',args=fakeMicFlags(path);
    expect(args).toEqual(['--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+path+'%noloop','--auto-accept-camera-and-microphone-capture']);
    expect(()=>exactFakeMicFlags(['chromium',...args],path)).not.toThrow();
    for(const other of [[],[args[0]], [args[1]], [args[2]], [args[0],args[1]], [args[0],args[1].replace('%noloop',''),args[2]],
      [...args,args[0]], [...args,args[2]], [...args,'--auto-accept-camera-and-microphone-capture=other'],
      [...args,'--use-file-for-fake-audio-capture=/other.wav'], [args[0],args[1]+'x',args[2]],
      [args[0],args[1], '--auto-accept-camera-and-microphone-capture=deny'],
      ...['--use-fake-ui-for-media-stream','--use-fake-ui-for-media-stream=deny','--use-file-for-fake-video-capture=/other',
          '--auto-select-desktop-capture-source=anything','--auto-select-screen-capture-source=anything',
          '--auto-select-tab-capture-source-by-title=anything','--auto-select-window-capture-source-by-title=anything',
          '--enable-usermedia-screen-capturing','--allow-http-screen-capture'].map(flag=>[...args,flag])])
      expect(()=>exactFakeMicFlags(other,path)).toThrow();
    // Exact Chromium POSIX prefixes and terminator; a one-hyphen spelling
    // or padded argument may still be parsed as the same actual switch.
    for(const extra of [
      '-use-fake-ui-for-media-stream','-use-fake-ui-for-media-stream=deny',
      '-auto-accept-camera-and-microphone-capture=deny','-use-file-for-fake-audio-capture=/other.wav',
      '-use-fake-device-for-media-stream=deny','-auto-select-tab-capture-source-by-title=anything',
      ' -use-fake-ui-for-media-stream ', ' --auto-accept-camera-and-microphone-capture ',
      '\t-use-file-for-fake-audio-capture=/other.wav ', '--', '\t-- ',
    ])expect(()=>exactFakeMicFlags([...args,extra],path)).toThrow();
    expect(()=>exactFakeMicFlags(['--',...args],path)).toThrow();
    expect(()=>exactFakeMicFlags(args.map(x=>x.slice(1)),path)).toThrow();
    expect(()=>exactFakeMicFlags([args[0],args[1],'-'+args[2].slice(2)],path)).toThrow();
    expect(()=>fakeMicFlags('jfk.wav')).toThrow();
    expect(()=>fakeMicFlags('/fixture/file%noloop.wav')).toThrow();
  });
  it('recognition oracle accepts two ordered anchors and exact rendered draft (not normalized or synthesized text)',()=>{
    expect(checkedRecognition({text:'  '+recognized+'  '})).toBe(recognized);
    expect(exactDraft('Typed first. '+recognized,recognized)).toBe(true);
    for(const wrong of ['',recognized,'Typed first. '+recognized+' ','Typed first. '+recognized.toLowerCase()])expect(exactDraft(wrong,recognized)).toBe(false);
    for(const text of ['', 'blue train station', 'ask what you can do for your country ask not what your country can do for you', 'ask not what your country can do for you', recognized+' '+recognized, '\u0000'+recognized])
      expect(()=>checkedRecognition({text})).toThrow();
    expect(()=>checkedRecognition({transcript:recognized})).toThrow();
    expect(()=>checkedRecognition({text:123})).toThrow();
  });
  it('only exact app GET/HEAD and local health GET/inference POST are allowed',()=>{
    expect(voiceRequest('GET',APP_ORIGIN+'/')).toBe('app');
    expect(voiceRequest('HEAD',APP_ORIGIN+'/')).toBe('app');
    expect(voiceRequest('GET',WHISPER_ORIGIN+'/health')).toBe('health');
    expect(voiceRequest('POST',WHISPER_ORIGIN+'/inference')).toBe('inference');
    for(const [method,url] of [['POST',APP_ORIGIN+'/'],['POST',WHISPER_ORIGIN+'/load'],['GET',WHISPER_ORIGIN+'/inference'],['POST',WHISPER_ORIGIN+'/inference?x=1'], ['POST','http://127.0.0.1:8179/inference'],['POST','https://127.0.0.1:8178/inference'],['POST','http://localhost:8178/inference'], ['POST','http://user@127.0.0.1:8178/inference'], ['GET','https://remote.invalid/health'], ['GET','invalid']])expect(voiceRequest(method,url)).toBe('forbidden');
  });
});
