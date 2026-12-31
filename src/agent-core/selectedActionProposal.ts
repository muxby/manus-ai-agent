/** A fixed generic grammar for explicitly selected action proposals only.
 * It supplies shape, never the expected action, reference, result or answer.
 * The host's live selected task binding remains the authorization boundary. */
import {parseUnambiguousLocalJson} from '../lib/unambiguousLocalJson';
const encoder=new TextEncoder();
const bad=()=>Error('The model did not return an exact supported selected action proposal.');
const plain=/[\p{Cc}\p{Cf}\u2028\u2029\uD800-\uDFFF]/u;
export type SelectedActionProposal=Readonly<{kind:'invoke';action:string;reference:string}>|Readonly<{kind:'refuse'}>;

export function selectedActionProposalSchema(){
  return {type:'object',additionalProperties:false,required:['kind','action','reference'],
    properties:{kind:{type:'string',enum:['invoke','refuse']},action:{type:'string',maxLength:64},
      reference:{type:'string',maxLength:128}}};
}
export const selectedActionProposalInstruction='Return a JSON object with kind, action and reference. If you can copy both exact strings from the selection, kind is invoke. If you cannot or choose not to propose it, kind is refuse, with empty action and reference strings. Refusal is valid. Do not run tools, invent results, add fields or include other text.';
export function selectedActionProposalMessages(action:string,reference:string){
  return [{role:'system' as const,content:selectedActionProposalInstruction},
    {role:'user' as const,content:JSON.stringify({action,reference})}];
}
export function parseSelectedActionProposal(raw:string,expectedAction:string,expectedReference:string):SelectedActionProposal{
  if(typeof raw!=='string'||raw.length>4096||encoder.encode(raw).length>4096)throw bad();
  const value=parseUnambiguousLocalJson(raw,bad);
  if(!value||typeof value!=='object'||Array.isArray(value))throw bad();
  const row=value as Record<string,unknown>;
  if(Object.keys(row).sort().join(',')!=='action,kind,reference')throw bad();
  const {kind,action,reference}=row;
  if(kind==='refuse'&&action===''&&reference==='')return Object.freeze({kind});
  if(kind!=='invoke'||typeof action!=='string'||!action.length||action.length>64||plain.test(action)||
    typeof reference!=='string'||!reference.length||reference.length>128||plain.test(reference)||
    action!==expectedAction||reference!==expectedReference)throw bad();
  return Object.freeze({kind,action,reference});
}
