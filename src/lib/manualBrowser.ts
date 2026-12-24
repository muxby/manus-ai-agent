import { parseWebUrl } from './localTextUtilities';

export const MAX_MANUAL_BROWSER_ADDRESS_BYTES = 2048;
export const INVALID_MANUAL_ADDRESS = 'Enter a complete HTTP(S) address without credentials, spaces, or control characters.';
const ambiguous = /[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\uD800-\uDFFF]/u;

// A manual user address only. No implicit scheme/search, file paths, custom
// protocols, credential-bearing URLs, control chars, or URL auto-navigation.
export function canonicalManualBrowserAddress(value:unknown):string {
  if(typeof value!=='string'||!value.length||value.length>MAX_MANUAL_BROWSER_ADDRESS_BYTES
    || new TextEncoder().encode(value).length>MAX_MANUAL_BROWSER_ADDRESS_BYTES || ambiguous.test(value)) {
    throw new Error(INVALID_MANUAL_ADDRESS);
  }
  try {
    parseWebUrl(value);
    const canonical=new URL(value).href;
    if(new TextEncoder().encode(canonical).length>MAX_MANUAL_BROWSER_ADDRESS_BYTES)throw Error();
    return canonical;
  } catch { throw new Error(INVALID_MANUAL_ADDRESS); }
}

export function packagedBrowserOpenerAvailable(href:string, hasInvoke:boolean):boolean {
  if(!hasInvoke)return false;
  try{
    const url=new URL(href);
    return !url.port&&!url.username&&!url.password&&
      ((url.protocol==='tauri:'&&url.hostname==='localhost')
      ||(['http:','https:'].includes(url.protocol)&&url.hostname==='tauri.localhost'));
  }catch{return false;}
}

export function systemBrowserAvailable():boolean{
  if(typeof window==='undefined')return false;
  const runtime=(window as Window & {__TAURI_INTERNALS__?:{invoke?:unknown}}).__TAURI_INTERNALS__;
  return packagedBrowserOpenerAvailable(window.location.href,typeof runtime?.invoke==='function');
}

// Existing native command is hardened independently. Browser mode never
// substitutes a popup or reports a pretend launch.
export async function requestSystemBrowserOpen(value:unknown,signal?:AbortSignal):Promise<void>{
  const url=canonicalManualBrowserAddress(value);
  if(!systemBrowserAvailable())throw new Error('System browser requests require the packaged Manus desktop app.');
  signal?.throwIfAborted();
  try{
    const {invoke}=await import('@tauri-apps/api/core');
    signal?.throwIfAborted();
    await invoke<void>('open_external_url',{url});
  }catch(error){
    if(signal?.aborted)signal.throwIfAborted();
    throw new Error('The system browser request could not be completed.');
  }
}
