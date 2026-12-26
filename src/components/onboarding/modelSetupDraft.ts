import { providerRegistry } from '../../providers/ProviderRegistry';
import { DEFAULT_OLLAMA_ENDPOINT,providerAccessPoint,canonicalOllamaTag,selectedOllamaTag } from '../../providers/localOllama';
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
  requiresExplicitEndpoint?:true;
}

export function defaultWizardAccessPoint(provider:string):string {
  if(provider==='ollama')return DEFAULT_OLLAMA_ENDPOINT;
  if(isRuntimeProvider(provider))return cloudCredentialEndpoint(provider);
  return '';
}

// Empty fields deliberately use the shown provider default, not a constructed
// destination from another provider or model name.
export function wizardEndpoint(provider:string,value:string,requiresExplicitEndpoint=false):string {
  const supported=requireRuntimeProvider(provider);
  if(requiresExplicitEndpoint&&!value.trim())throw Error('Enter a valid access point or explicitly choose the default before continuing.');
  return providerAccessPoint(value.trim() || defaultWizardAccessPoint(supported),supported);
}
function modelName(value:unknown):string {
  if(typeof value!=='string')return '';
  const name=value.trim();
  return name.length && name.length<=256&&!/[\p{Cc}\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff\uD800-\uDFFF]/u.test(name)?name:'';
}

// The saved pair, including a provider-scoped access point, is real
// configuration but not evidence of a successful connection or installed model.
export function wizardModelDraft(saved:SavedModel,accessPoints:Record<string,unknown>,selection=saved.provider):WizardModelDraft {
  if(!isRuntimeProvider(selection))return {provider:'',baseUrl:'',cloudModel:''};
  const sameProvider=saved.provider===selection;
  const scoped=Object.hasOwn(accessPoints,selection)?accessPoints[selection]:undefined;
  const legacy=sameProvider?saved.baseUrl:undefined;
  const malformedScoped=scoped!==undefined&&scoped!==null&&typeof scoped!=='string';
  const malformedLegacy=legacy!==undefined&&legacy!==null&&typeof legacy!=='string';
  // Validate the stored value before returning anything to the form. A bad
  // URL can contain credentials or other private text; do not display it. A
  // blanked unsafe value is NOT the normal optional default field.
  let baseUrl='',requiresExplicitEndpoint=false;
  try{
    if(malformedScoped||(malformedLegacy&&!(typeof scoped==='string'&&scoped.trim())))throw Error('Invalid saved address.');
    const candidate=typeof scoped==='string'&&scoped.trim()?scoped.trim():
      typeof legacy==='string'&&legacy?legacy.trim():defaultWizardAccessPoint(selection);
    if(!candidate)throw Error('Invalid saved address.');
    // Only the validated normalized loopback/official destination reaches the
    // form. This retains a valid endpoint without reflecting raw saved text.
    baseUrl=wizardEndpoint(selection,candidate);
  }catch{requiresExplicitEndpoint=true;}
  const cloudModel=selection==='ollama'?'':sameProvider&&modelName(saved.model)
    ? modelName(saved.model) : providerRegistry.getProvider(selection)?.defaultModel??'';
  let localChoice:WizardLocalChoice|undefined;
  if(selection==='ollama'&&sameProvider&&!requiresExplicitEndpoint&&!malformedLegacy){
    // An inconsistent legacy per-provider endpoint cannot confer a local
    // model selection to the other endpoint. Normally Settings saves both
    // together. Even a consistent saved selection remains unverified.
    // Use the same validation as Settings and runtime. A malformed saved
    // tag must not become a different preselected tag by stripping twice.
    const name=selectedOllamaTag(saved.model);
    try {
      const endpoint=wizardEndpoint(selection,baseUrl);
      const savedEndpoint=typeof saved.baseUrl==='string'&&saved.baseUrl.trim()
        ? wizardEndpoint(selection,saved.baseUrl) : endpoint;
      // Preserve the wizard's existing stricter display check (including
      // line/paragraph separators) without broadening runtime tag rules.
      if(name&&modelName(name)===name&&savedEndpoint===endpoint)localChoice={name,endpoint,kind:'saved'};
    } catch {/* invalid legacy endpoint: choose a valid one and scan */}
  }
  return {provider:selection,baseUrl,cloudModel,localChoice,...(requiresExplicitEndpoint?{requiresExplicitEndpoint:true as const}:{})};
}

export function usableLocalModel(choice:WizardLocalChoice|undefined,endpoint:string|undefined):string {
  return endpoint&&choice?.endpoint===endpoint?choice.name:'';
}

export function discoveredSelection(names:readonly string[],endpoint:string,previous?:WizardLocalChoice):WizardLocalChoice|undefined{
  // Discovery has already filtered the eligible catalog. Retain the exact
  // previous tag spelling only for its own endpoint and equivalent model;
  // Continue still checks that tag afresh before saving the configuration.
  const previousName=previous?.endpoint===endpoint?previous.name:undefined;
  const name=previousName&&names.some(tag=>canonicalOllamaTag(tag)===canonicalOllamaTag(previousName))
    ?previousName:names.length===1?names[0]:'';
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
