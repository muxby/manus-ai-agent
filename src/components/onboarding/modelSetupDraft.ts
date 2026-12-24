import { providerRegistry } from '../../providers/ProviderRegistry';
import { DEFAULT_OLLAMA_ENDPOINT,providerAccessPoint } from '../../providers/localOllama';
import { cloudCredentialEndpoint } from '../../providers/cloudCredentialEndpoint';
import { isRuntimeProvider,requireRuntimeProvider } from '../../providers/runtimeProviders';

type SavedModel = {provider?:unknown;model?:unknown;baseUrl?:unknown};
export type WizardLocalChoice = {name:string;endpoint:string;kind:'saved'|'discovered'|'retained'};
export type WizardCatalog = {endpoint:string;names:string[]};
export interface WizardModelDraft {
  provider:string;
  baseUrl:string;
  cloudModel:string;
  localChoice?:WizardLocalChoice;
}

export function defaultWizardAccessPoint(provider:string):string {
  if(provider==='ollama')return DEFAULT_OLLAMA_ENDPOINT;
  if(isRuntimeProvider(provider))return cloudCredentialEndpoint(provider);
  return '';
}

// Empty fields deliberately use the shown provider default, not a constructed
// destination from another provider or model name.
export function wizardEndpoint(provider:string,value:string):string {
  const supported=requireRuntimeProvider(provider);
  return providerAccessPoint(value.trim() || defaultWizardAccessPoint(supported),supported);
}
function modelName(value:unknown,local=false):string {
  if(typeof value!=='string')return '';
  const trimmed=value.trim();
  const name=local?trimmed.replace(/^local:/,'').trim():trimmed;
  return name.length && name.length<=256&&!/[\p{Cc}\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff\uD800-\uDFFF]/u.test(name)?name:'';
}

// The saved pair, including a provider-scoped access point, is real
// configuration but not evidence of a successful connection or installed model.
export function wizardModelDraft(saved:SavedModel,accessPoints:Record<string,unknown>,selection=saved.provider):WizardModelDraft {
  if(!isRuntimeProvider(selection))return {provider:'',baseUrl:'',cloudModel:''};
  const sameProvider=saved.provider===selection;
  const scoped=Object.hasOwn(accessPoints,selection)?accessPoints[selection]:undefined;
  const baseUrl=typeof scoped==='string' ? scoped.trim() || defaultWizardAccessPoint(selection)
    : sameProvider&&typeof saved.baseUrl==='string'&&saved.baseUrl.trim() ? saved.baseUrl.trim()
      : defaultWizardAccessPoint(selection);
  const cloudModel=selection==='ollama'?'':sameProvider&&modelName(saved.model)
    ? modelName(saved.model) : providerRegistry.getProvider(selection)?.defaultModel??'';
  let localChoice:WizardLocalChoice|undefined;
  if(selection==='ollama'&&sameProvider){
    // An inconsistent legacy per-provider endpoint cannot confer a local
    // model selection to the other endpoint. Normally Settings saves both
    // together. Even a consistent saved selection remains unverified.
    const name=modelName(saved.model,true);
    try {
      const endpoint=wizardEndpoint(selection,baseUrl);
      const savedEndpoint=typeof saved.baseUrl==='string'&&saved.baseUrl.trim()
        ? wizardEndpoint(selection,saved.baseUrl) : endpoint;
      if(name&&savedEndpoint===endpoint)localChoice={name,endpoint,kind:'saved'};
    } catch {/* invalid legacy endpoint: choose a valid one and scan */}
  }
  return {provider:selection,baseUrl,cloudModel,localChoice};
}

export function usableLocalModel(choice:WizardLocalChoice|undefined,endpoint:string|undefined):string {
  return endpoint&&choice?.endpoint===endpoint?choice.name:'';
}

export function discoveredSelection(names:readonly string[],endpoint:string,previous?:WizardLocalChoice):WizardLocalChoice|undefined{
  const name=previous?.endpoint===endpoint&&names.includes(previous.name)?previous.name:names.length===1?names[0]:'';
  return name?{name,endpoint,kind:'discovered'}:undefined;
}

export type SetupScanTicket = Readonly<{endpoint:string;controller:AbortController}>;
// Own exactly one explicit scan. Cancel/unmount invalidates its entire
// result, including the loading state; a stale finally cannot finish a new scan.
export class SetupScanOwner {
  private ticket?:SetupScanTicket;
  begin(endpoint:string):SetupScanTicket|undefined{
    if(this.ticket)return;
    return this.ticket=Object.freeze({endpoint,controller:new AbortController()});
  }
  owns(ticket:SetupScanTicket):boolean{return this.ticket===ticket&&!ticket.controller.signal.aborted;}
  finish(ticket:SetupScanTicket):boolean{
    if(!this.owns(ticket))return false;
    this.ticket=undefined;
    return true;
  }
  cancel():boolean{
    const ticket=this.ticket;
    this.ticket=undefined;
    if(!ticket)return false;
    ticket.controller.abort();
    return true;
  }
}
