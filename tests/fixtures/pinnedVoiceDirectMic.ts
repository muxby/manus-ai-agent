// Failure-only diagnostic. Never runs on a passing primary app flow, never
// reads PCM/device labels, and cannot produce or replace a speech receipt.
import { chromium, type Browser } from '@playwright/test';
import { APP_ORIGIN,exactFakeMicFlags,fakeMicFlags,loadPinnedInputs,requireVoice,type PinnedInputs } from './pinnedVoiceAcceptance';
import { DIRECT_MIC_RESULTS,markDirectMicResult,type DirectMicResult,type VoiceStage } from './pinnedVoiceDiagnostics';

export const directMicNeeded=(stage:VoiceStage):boolean=>[
  'mic-input-request-failed','mic-input-security-error','mic-input-invalid-state','mic-input-type-error',
  'mic-input-not-supported','mic-input-unknown-error','mic-input-timeout','mic-permission-denied',
  'mic-no-compatible-device','mic-not-readable',
].includes(stage);
export function fixedDirectMicResult(value:unknown):DirectMicResult {
  return typeof value==='string'&&DIRECT_MIC_RESULTS.includes(value as DirectMicResult)?value as DirectMicResult:'direct-mic-probe-failed';
}
export async function directMicDiagnostic(inputs:PinnedInputs):Promise<void>{
  let browser:Browser|undefined,result:DirectMicResult='direct-mic-probe-failed';
  try{
    requireVoice(loadPinnedInputs().sample===inputs.sample,'exact immutable fake source before independent diagnostic');
    browser=await chromium.launch({headless:true,args:fakeMicFlags(inputs.sample),timeout:12000});
    const cdp=await browser.newBrowserCDPSession();
    try{exactFakeMicFlags((await cdp.send('Browser.getBrowserCommandLine')).arguments,inputs.sample);}
    finally{await cdp.detach();}
    const context=await browser.newContext({serviceWorkers:'block'});
    await context.grantPermissions(['microphone'],{origin:APP_ORIGIN});
    const page=await context.newPage();
    const diagnostic=APP_ORIGIN+'/__manus_pinned_mic_diagnostic';
    // An inert minimal diagnostic document at the identical secure loopback
    // origin, not an app replacement. No remote, app or speech requests.
    await context.route('**/*',route=>route.request().isNavigationRequest()&&route.request().method()==='GET'&&route.request().url()===diagnostic
      ?route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><button id="record">Check fake microphone once</button><div id="result"></div>'})
      :route.abort());
    await page.goto(diagnostic,{timeout:8000});
    await page.evaluate(()=>{
      if(!window.isSecureContext||document.hidden||typeof navigator.mediaDevices?.getUserMedia!=='function')throw Error('Independent microphone probe unavailable.');
      const button=document.getElementById('record')!,result=document.getElementById('result')!;
      let finished=false;
      const finish=(code:string)=>{if(!finished){finished=true;result.dataset.result=code;}};
      const failed=(error:unknown)=>{
        const fixed:Record<string,string>={NotAllowedError:'direct-mic-permission-denied',NotFoundError:'direct-mic-no-device',
          OverconstrainedError:'direct-mic-overconstrained',NotReadableError:'direct-mic-not-readable',AbortError:'direct-mic-aborted',
          SecurityError:'direct-mic-security-error',InvalidStateError:'direct-mic-invalid-state',TypeError:'direct-mic-type-error',
          NotSupportedError:'direct-mic-not-supported',UnknownError:'direct-mic-unknown-error',TimeoutError:'direct-mic-browser-timeout'};
        let name:unknown;try{name=(error as {name?:unknown})?.name;}catch{/* fixed fallback */}
        finish(typeof name==='string'&&Object.hasOwn(fixed,name)?fixed[name]:'direct-mic-other-error');
      };
      button.addEventListener('click',()=>{
        const timeout=setTimeout(()=>finish('direct-mic-probe-timeout'),15000);
        // Exactly the product's single default-microphone request, actual
        // browser API and trusted click, no PCM/worklet/stream recorder.
        try{
          void navigator.mediaDevices.getUserMedia({audio:{channelCount:1}}).then(stream=>{
            let code='direct-mic-track-stop-failed';
            try{
              const tracks=stream.getTracks();
              let live=false,inspected=false,stopped=true;
              try{live=stream.getAudioTracks().some(track=>track.readyState==='live');inspected=true;}
              finally{
                for(const track of tracks)try{track.stop();}catch{stopped=false;}
              }
              if(inspected&&stopped&&tracks.every(track=>track.readyState==='ended'))code=live?'direct-mic-granted-and-stopped':'direct-mic-no-live-track';
            }catch{/* browser close also releases all granted tracks */}
            clearTimeout(timeout);finish(code);
          },error=>{clearTimeout(timeout);failed(error);});
        }catch(error){clearTimeout(timeout);failed(error);}
      },{once:true});
    });
    await page.getByRole('button',{name:'Check fake microphone once',exact:true}).click({timeout:5000});
    await page.waitForFunction(()=>typeof document.getElementById('result')?.dataset.result==='string',undefined,{timeout:17000});
    result=fixedDirectMicResult(await page.locator('#result').getAttribute('data-result'));
  }catch{/* emit only a fixed diagnostic; the original app failure is authoritative */}
  finally{if(browser)try{await browser.close();}catch{result='direct-mic-browser-cleanup-failed';}}
  markDirectMicResult(result);
}
