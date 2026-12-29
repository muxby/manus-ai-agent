import { isTauri } from '@tauri-apps/api/core';
import { invoke } from '../../lib/ipc';
import type { Tool, ToolResult } from '../types';

type OutputOwner=Readonly<{epoch:object;current:()=>boolean}>;
export type OutputPickerLease=Readonly<{current:()=>boolean;adopt:()=>OutputOwner|undefined}>;
type OutputGrant = Readonly<{sessionId:string;id:string;target:string;owner:OutputOwner}>;
export type NewTextProposal = { readonly name: string; readonly text: string };
export const OUTPUT_MAX_BYTES = 4096;
// Keep this limit aligned with workspace_scope.rs. A separator and a maximum
// 64-character .txt basename must fit in the destination preview.
export const OUTPUT_MAX_FOLDER_UTF16 = 4096 - 65;
const nativeSelectionId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ambiguousPath = /[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\uD800-\uDFFF]/u;

export function outputFolderCancelNotice(replacedSelection: boolean) {
  return replacedSelection
    ? 'No output folder selected. Changing folders disconnects the previous folder, even if you cancel.'
    : 'No output folder selected.';
}
let access: OutputGrant | undefined;
let choosing=false;
let pendingPick: {sessionId:string;retired:boolean}|undefined;
const listeners = new Set<() => void>();

function setOutputGrant(grant: OutputGrant | undefined) {
  access = grant;
  listeners.forEach(listener => listener());
}

export function subscribeOutputFolder(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function ownerCurrent(owner:OutputOwner):boolean{
  try{return owner.current()===true;}catch{return false;}
}
export function getOutputFolder(sessionId: string | null) {
  const grant=access;
  return sessionId !== null&&isTauri()&&grant?.sessionId===sessionId&&ownerCurrent(grant.owner)&&access===grant?grant:undefined;
}
const nativeRevoke=(sessionId:string,id:string)=>invoke<void>('workspace_revoke_output',{sessionId,id});
const revoking=new WeakMap<OutputGrant,Promise<void>>();
function retireGrant(grant:OutputGrant):Promise<void>{
  const prior=revoking.get(grant);
  if(prior)return prior;
  // Record the exact revocation before notifying listeners, which may
  // synchronously replace or retire this same capability.
  const revocation=Promise.resolve().then(()=>nativeRevoke(grant.sessionId,grant.id));
  revoking.set(grant,revocation);
  try{if(access===grant)setOutputGrant(undefined);}catch{/* Local access is already gone; still send native revoke. */}
  return revocation;
}
export function retireOutputFolderUnless(valid:(sessionId:string,epoch:object)=>boolean){
  const grant=access;
  if(grant&&(!valid(grant.sessionId,grant.owner.epoch)||!ownerCurrent(grant.owner))){
    void retireGrant(grant).catch(()=>{/* local access is gone; native Yes/RunGate remain authoritative */});
  }
}
export async function chooseOutputFolder(sessionId: string,lease:OutputPickerLease) {
  if (!isTauri()) throw Error('Create new text files in the desktop app. This browser workspace is read-only.');
  if (choosing) throw Error('The folder picker is already open.');
  const attempt={sessionId,retired:false};
  const liveLease=()=>{try{return lease.current()===true;}catch{return false;}};
  if(!liveLease())return;
  const current=()=>pendingPick===attempt&&!attempt.retired&&liveLease();
  pendingPick=attempt;choosing=true;
  try {
    if (access) await retireGrant(access);
    if(!current())return;
    const result = await invoke<{ id: string; target: string } | null>('workspace_pick_output', { sessionId });
    if (!result) return;
    const id=Object.getOwnPropertyDescriptor(result,'id'),target=Object.getOwnPropertyDescriptor(result,'target');
    const value=id?.enumerable&&Object.hasOwn(id,'value')?id.value:undefined;
    const name=target?.enumerable&&Object.hasOwn(target,'value')?target.value:undefined;
    const validId=typeof value==='string'&&nativeSelectionId.test(value);
    if(!validId)throw Error('No valid output folder selected. Reopen the app to clear the desktop selection.');
    // A native selection may already exist; retire exactly this returned
    // ID before any stale renderer receipt can become visible to a tool.
    const discard=async()=>{
      try{await nativeRevoke(sessionId,value);}catch{throw Error('No valid output folder selected. Reopen the app to clear the desktop selection.');}
    };
    if(typeof name!=='string'||!name||name.length>OUTPUT_MAX_FOLDER_UTF16||ambiguousPath.test(name)){
      await discard();
      throw Error('Choose a shorter output folder with a valid Unicode path and no control or directional formatting characters.');
    }
    if(!current()){await discard();return;}
    let owner:OutputOwner|undefined;
    try{owner=lease.adopt();}catch{await discard();return;}
    if(!owner||!owner.epoch||typeof owner.epoch!=='object'||!ownerCurrent(owner)||!current()){await discard();return;}
    const grant=Object.freeze({sessionId,id:value,target:name,owner:Object.freeze({...owner})});
    if(!ownerCurrent(grant.owner)||!current()){await discard();return;}
    try{setOutputGrant(grant);}catch{await retireGrant(grant);return;}
    if(access!==grant||!current()||!ownerCurrent(grant.owner)){await retireGrant(grant);return;}
    return grant;
  }finally{
    if(pendingPick===attempt)pendingPick=undefined;
    choosing=false;
  }
}

export async function disconnectOutputFolder(sessionId:string,expected?:OutputGrant) {
  if(expected===undefined&&pendingPick?.sessionId===sessionId)pendingPick.retired=true;
  const grant=access;
  if(!grant||grant.sessionId!==sessionId||expected!==undefined&&grant!==expected)return;
  await retireGrant(grant);
}

export function newTextProposal(value: unknown): NewTextProposal | undefined {
  if(!value||typeof value!=='object')return;
  let name:unknown,text:unknown;
  try{
    if(![Object.prototype,null].includes(Object.getPrototypeOf(value))||Reflect.ownKeys(value).length!==2)return;
    const n=Object.getOwnPropertyDescriptor(value,'name'),t=Object.getOwnPropertyDescriptor(value,'text');
    if(!n?.enumerable||!t?.enumerable||!Object.hasOwn(n,'value')||!Object.hasOwn(t,'value'))return;
    name=n.value;text=t.value;
  }catch{return;}
  if(typeof name!=='string'||typeof text!=='string')return;
  if (text.length > OUTPUT_MAX_BYTES || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,59}\.txt$/.test(name) || !name.endsWith('.txt')
    || /^(?:AUX|CON|NUL|PRN|CONIN|CONOUT|COM[0-9]|LPT[0-9])\./i.test(name)
    || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(text.replace(/[\r\n\t]/g, ''))
    || /[\uD800-\uDFFF]/u.test(text)
    || new TextEncoder().encode(text).length > OUTPUT_MAX_BYTES) return;
  return Object.freeze({name,text});
}

export function outputTarget(folder: OutputGrant, proposal: NewTextProposal) {
  const isWindows = /^(?:[A-Za-z]:[\\/]|\\\\)/.test(folder.target);
  const parent = isWindows ? folder.target.replace(/[\\/]+$/, '') : folder.target.replace(/\/+$/, '');
  return `${parent}${isWindows ? '\\' : '/'}${proposal.name}`;
}

function failure(error: string, errorCode?: ToolResult['errorCode']): ToolResult {
  return { success: false, output: null, error, errorCode, duration_ms: 0 };
}

export type OutputConsentScope=Readonly<{sessionId:string;runId:string;signal:AbortSignal;current:()=>boolean}>;
export async function commitNewText(
  folder: OutputGrant, proposal: NewTextProposal, scope: OutputConsentScope,
): Promise<ToolResult> {
  if (!scope.runId||scope.signal.aborted||!scope.current()||getOutputFolder(scope.sessionId)!==folder||!scope.current()) {
    return failure('No output folder access for this task.');
  }
  try {
    // Use the original approved run/session scalars, not another read of
    // mutable agent context after the final current-receipt check.
    const result = await invoke<{ created: boolean; bytes: number }>('workspace_create_new_text', {
      sessionId:scope.sessionId,runId:scope.runId,id:folder.id,name:proposal.name,text:proposal.text,
    });
    if (result?.created === false) return failure('Native confirmation was not granted. No file was created.', 'permission_denied');
    if (result?.created !== true || result.bytes !== new TextEncoder().encode(proposal.text).length) {
      return failure('No verified creation receipt was returned. Check the selected folder before retrying.');
    }
    // Don't send the user's absolute path or entire text back in the observation.
    return { success:true, output:{name:proposal.name,bytes:result.bytes}, duration_ms:0 };
  } catch (err) {
    return failure(typeof err === 'string' ? err : err instanceof Error ? err.message : 'Desktop file creation failed.');
  }
}

export const CreateWorkspaceTextTool: Tool = {
  name: 'Workspace.createText',
  category: 'FileSystem',
  requiresConfirmation: true,
  isDestructive: false,
  description: 'Create one new .txt file in the output folder chosen in the desktop app. Only simple file names, never paths; no existing files can be replaced. Maximum 4 KiB. Show the user the exact text and require approval.',
  schema: { type:'object', properties:{name:{type:'string'},text:{type:'string'}}, required:['name','text'],
    additionalProperties:false },
  async execute() {
    return failure('File creation requires the interactive permission flow.');
  },
};
