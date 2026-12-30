import {localOllamaEndpoint} from '../providers/localOllama';

// Source-only broker for one renderer. Integrating every local inference
// entry point (including the pre-team planner) with a shared native/app-lifetime
// broker is a prerequisite; importing this module alone does not govern them.
// No call to fetch, server probing, process control, or speculative reset.
declare const inferenceBrand:unique symbol;
export type LocalInferenceTicket=Readonly<{[inferenceBrand]:true}>;
type Slot=Readonly<{ticket:LocalInferenceTicket;quarantined:boolean}>;
const slots=new Map<number,Slot>();
const ticketPorts=new WeakMap<object,number>();
export function canonicalTeamEndpoint(value:unknown):string{
  if(typeof value!=='string'||!value||localOllamaEndpoint(value)!==value)
    throw new Error('An exact selected Ollama loopback endpoint is required.');
  return value;
}
function recipientPort(endpoint:string):number{
  const u=new URL(canonicalTeamEndpoint(endpoint));
  // Loopback host aliases can address a single local server. Conservatively
  // group localhost/IPv4/IPv6 (and schemes at the same effective port). This
  // cannot identify different local ports that proxy to one upstream server.
  return u.port?Number(u.port):u.protocol==='https:'?443:80;
}
export function localInferenceAvailable(endpoint:string):boolean{
  return !slots.has(recipientPort(endpoint));
}
// Only trusted transport/runner code may call this immediately at its actual
// precisely reviewed generation dispatch. No model, UI string or grant can
// release another request; a ticket is identity-only.
export function reserveLocalInference(endpoint:string):LocalInferenceTicket|null{
  const port=recipientPort(endpoint);
  if(slots.has(port))return null;
  const ticket=Object.freeze({}) as LocalInferenceTicket;
  slots.set(port,Object.freeze({ticket,quarantined:false}));ticketPorts.set(ticket,port);
  return ticket;
}
// Call ONLY when exact generation termination is established by the trusted
// native broker (e.g. verified exit of the exact owned provider job), or it can
// prove it never invoked generation. Fetch abort/rejection is not that proof.
export function acknowledgeInferenceTermination(ticket:LocalInferenceTicket):boolean{
  const port=ticketPorts.get(ticket);if(port===undefined)return false;
  const slot=slots.get(port);
  if(!slot||slot.ticket!==ticket||slot.quarantined)return false;
  ticketPorts.delete(ticket);slots.delete(port);return true;
}
// An unconfirmed generation quarantines its recipient for this module lifetime.
// No timer, setting change, new root, old callback, model alias or user button
// clears it. A true app/native shared broker needs separately verified recovery.
export function quarantineLocalInference(ticket:LocalInferenceTicket):boolean{
  const port=ticketPorts.get(ticket);if(port===undefined)return false;
  const slot=slots.get(port);
  if(!slot||slot.ticket!==ticket||slot.quarantined)return false;
  slots.set(port,Object.freeze({ticket,quarantined:true}));return true;
}
