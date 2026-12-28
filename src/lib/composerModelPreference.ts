import {isRuntimeProvider} from '../providers/runtimeProviders';
import {resolveOllamaEndpointChoice,selectedOllamaTag} from '../providers/localOllama';
import type {KeyPresence} from '../store/useSettingsStore';

const providerNames={anthropic:'Anthropic',openai:'OpenAI',google:'Google',ollama:'Ollama'} as const;
type SavedPreference={provider?:unknown;model?:unknown;baseUrl?:unknown};
type Summary=Readonly<{title:string;detail:string}>;

// Display only bounded ordinary user-saved model identifiers, not malformed
// values or unsupported providers. No endpoint or credential field is rendered.
// The label is a preference, not a promise about access or task routing.
function displayModel(value:unknown):string|undefined {
  if(typeof value!=='string'||value.length>256||!(/^[A-Za-z0-9]/).test(value)||/[^A-Za-z0-9._:\/-]/.test(value)||value.includes('://'))return;
  return value;
}

export function composerModelPreference(config:SavedPreference|null|undefined,localEndpoint:unknown,
  localDefaultEndpoint:string, presence?:KeyPresence, credentialPending=false):Summary {
  const provider=config?.provider;
  if(!isRuntimeProvider(provider)){
    return {title:'Unsupported model preference',detail:'Choose a supported provider in AI Models. Ollama needs no API key.'};
  }
  const name=providerNames[provider];
  const model=displayModel(provider==='ollama'?selectedOllamaTag(config?.model):config?.model);
  const title=model?`Primary preference: ${name} / ${model}`:`Primary preference: ${name} (review model name)`;
  if(provider==='ollama'){
    const endpoint=resolveOllamaEndpointChoice(localEndpoint,config?.baseUrl,localDefaultEndpoint);
    if(!endpoint.ok)return {title,detail:'Confirm the Ollama loopback access point in AI Models. No API key is needed.'};
    if(!model)return {title,detail:'Review the selected Ollama model tag in AI Models. No API key is needed.'};
    return {title,detail:'No API key needed. Server and selected tag are checked when a task starts; on-device inference is unverified.'};
  }
  if(!model)return {title,detail:'Review the selected cloud model in AI Models. Choose Ollama to use without an API key.'};
  if(credentialPending)return {title,detail:'Credential change in progress; service access is unverified.'};
  if(presence?.unavailable)return {title,detail:'Credential storage was unavailable; choose Ollama or review API Keys in Settings.'};
  if(presence?.saved===true)return {title,detail:'A saved key was found previously; service and model access are unverified.'};
  if(presence?.saved===false)return {title,detail:'No readable API key was found previously. Choose Ollama to use without a key.'};
  return {title,detail:'API key presence is unverified. Choose Ollama to use without an API key.'};
}
