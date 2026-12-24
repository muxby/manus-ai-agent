// Historical endpoint preferences never authorize sending a saved provider key
// to a different service. Proxies require a future explicitly bound credential.
const canonical = new Map([
  ['openai','https://api.openai.com/v1'],
  ['anthropic','https://api.anthropic.com'],
  ['google','https://generativelanguage.googleapis.com'],
]);
export function cloudCredentialEndpoint(provider:string, configured?:string): string {
  const known = canonical.get(provider);
  if (!known) throw Error('This provider has no supported cloud credential destination.');
  const raw=configured?.trim();
  if (!raw) return known;
  let candidate:URL;
  try { candidate=new URL(raw); }
  catch { throw Error('Choose the official HTTPS access point before using a saved cloud API key.'); }
  // Match an exact known API base, not arbitrary paths on the same host.
  if (candidate.username || candidate.password || candidate.search || candidate.hash ||
      candidate.href.replace(/\/+$/,'') !== known) {
    throw Error('Saved cloud API keys can only be used at the official provider access point. Custom proxies cannot receive these keys.');
  }
  return known;
}

// Shared with the offline model setup check. A legacy unbound custom address
// still needs explicit provider-scoped confirmation; a saved key is not a way
// around this requirement. Only fixed, safe messages describe invalid URLs.
export function resolveCloudCredentialEndpoint(provider:string,bound:unknown,legacy:unknown,defaultEndpoint?:string):string {
  if((bound!==undefined&&bound!==null&&typeof bound!=='string')||
     (legacy!==undefined&&legacy!==null&&typeof legacy!=='string'))
    throw Error('Confirm a valid access point for the selected provider in Settings → API Keys before running a task.');
  const configured=typeof bound==='string'?bound.trim():'';
  if(!configured&&legacy&&legacy!==defaultEndpoint)
    throw Error('Confirm the access point for the selected provider in Settings → API Keys before running a task.');
  return cloudCredentialEndpoint(provider,configured||defaultEndpoint);
}
