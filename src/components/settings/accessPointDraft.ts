import { providerAccessPoint } from '../../providers/localOllama';

export type AccessPointDraft = Readonly<{kind:'bound'|'default'|'legacy-confirm'|'invalid';value:string;notice?:string}>;
const invalid=():AccessPointDraft=>({kind:'invalid',value:'',notice:'The saved access point is invalid or unsupported. Enter a valid address or choose Use default before saving. No saved setting has changed.'});
const confirm=(value:string):AccessPointDraft=>({kind:'legacy-confirm',value,notice:'This previously configured access point is not confirmed for this provider. Review the address and choose Save to bind it. This editor does not test connectivity.'});
function normalize(provider:string,value:unknown):string|undefined {
  if(typeof value!=='string'||!value.trim())return;
  try{return providerAccessPoint(value,provider)||undefined;}catch{/* never display a malformed URL, which may contain credentials */}
}

/** Build the visible draft from this provider's own stored address or its
 * exact selected-primary legacy address. This does not validate a service,
 * read credentials, mutate saved settings, or contact the endpoint. */
export function accessPointDraft(provider:string,defaultAddress:string,bound:unknown,selectedProvider:unknown,selectedLegacy:unknown):AccessPointDraft {
  const legacy=selectedProvider===provider?selectedLegacy:undefined;
  if(bound!==undefined&&bound!==null&&typeof bound!=='string')return invalid();
  const malformedLegacy=legacy!==undefined&&legacy!==null&&typeof legacy!=='string';
  if(typeof bound==='string'&&bound.trim()){
    const safe=normalize(provider,bound);
    if(!safe)return invalid();
    // A valid scoped address exists, but malformed old primary metadata still
    // requires an explicit re-save to repair the active model's configuration.
    return malformedLegacy?confirm(safe):{kind:'bound',value:safe};
  }
  if(malformedLegacy)return invalid();
  if(typeof legacy==='string'&&legacy){
    const safe=normalize(provider,legacy);
    if(!safe)return invalid();
    if(legacy!==defaultAddress)return confirm(safe);
  }
  const safeDefault=normalize(provider,defaultAddress);
  if(!safeDefault)return invalid();
  return {kind:'default',value:safeDefault,notice:'Default access point. This editor does not test connectivity.'};
}
