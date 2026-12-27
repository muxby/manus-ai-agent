import { isParallelTextKind, validParallelWorkerText, MAX_WORKFLOW_INPUT, type ParallelTextKind } from '../../lib/workflowPureText';

export type ParallelBranch = 'first'|'second';
export type ParallelIdentity = Readonly<{token:string;branch:ParallelBranch;operation:ParallelTextKind}>;
export type ParallelPrepare = ParallelIdentity & Readonly<{kind:'prepare';text:string}>;
export type ParallelStart = ParallelIdentity & Readonly<{kind:'start'}>;
export type ParallelWorkerMessage = (ParallelIdentity & Readonly<{kind:'ready'}>) |
  (ParallelIdentity & Readonly<{kind:'result';output:string}>);

const tokenPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const branchValid=(value:unknown):value is ParallelBranch=>value==='first'||value==='second';
function exact(value:unknown,keys:readonly string[]):Record<string,unknown>|null {
  if(!value||typeof value!=='object')return null;
  try{
    const prototype=Object.getPrototypeOf(value);
    if(prototype!==Object.prototype&&prototype!==null)return null;
    const own=Reflect.ownKeys(value);
    if(own.length!==keys.length||!keys.every(key=>own.includes(key)))return null;
    const fields=Object.getOwnPropertyDescriptors(value);
    if(!keys.every(key=>fields[key]?.enumerable&&Object.hasOwn(fields[key],'value')))return null;
    return Object.fromEntries(keys.map(key=>[key,fields[key].value]));
  }catch{return null;}
}
function identity(value:Record<string,unknown>|null):ParallelIdentity|null {
  if(!value||typeof value.token!=='string'||!tokenPattern.test(value.token)||
    !branchValid(value.branch)||!isParallelTextKind(value.operation))return null;
  return {token:value.token,branch:value.branch,operation:value.operation};
}
export function sameParallelIdentity(a:ParallelIdentity,b:ParallelIdentity):boolean {
  return a.token===b.token&&a.branch===b.branch&&a.operation===b.operation;
}
export function readParallelPrepare(value:unknown):ParallelPrepare|null {
  const fields=exact(value,['kind','token','branch','operation','text']);
  const id=identity(fields);
  if(!fields||!id||fields.kind!=='prepare'||!validParallelWorkerText(fields.text))return null;
  return Object.freeze({...id,kind:'prepare',text:fields.text});
}
export function readParallelStart(value:unknown):ParallelStart|null {
  const fields=exact(value,['kind','token','branch','operation']);
  const id=identity(fields);
  return fields?.kind==='start'&&id?Object.freeze({...id,kind:'start'}):null;
}
export function readParallelWorkerMessage(value:unknown):ParallelWorkerMessage|null {
  const ready=exact(value,['kind','token','branch','operation']);
  const id=identity(ready);
  if(ready?.kind==='ready'&&id)return Object.freeze({...id,kind:'ready'});
  const result=exact(value,['kind','token','branch','operation','output']);
  const resultId=identity(result);
  if(result?.kind==='result'&&resultId&&typeof result.output==='string'&&result.output.length<=MAX_WORKFLOW_INPUT)
    return Object.freeze({...resultId,kind:'result',output:result.output});
  return null;
}
