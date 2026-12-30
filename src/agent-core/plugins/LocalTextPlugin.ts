// A data-only plugin format. It dispatches only to these built-in pure text
// operations; it never imports code, accesses hosts/files, or registers tools.
import {parseUnambiguousLocalJson} from '../../lib/unambiguousLocalJson';

const operations=['trim-lines','drop-empty-lines','count-words','count-lines'] as const;
type Operation=(typeof operations)[number];
export type LocalTextPlugin=Readonly<{name:string;version:string;steps:readonly Operation[]}>;
export type LocalTextInvocation=Readonly<{plugin:LocalTextPlugin;input:string}>;
const encoder=new TextEncoder();
const bad=()=>Error('Use a local-text/v1 recipe with a name, version, and one to four supported steps. No other fields or executable code are allowed.');
const stale=()=>Error('This review is no longer current. Review and approve a new request.');
const uncertain=/[\x00-\x08\x0b-\x1f\x7f-\x9f\p{Cf}\u2028\u2029\uD800-\uDFFF]/u;

export const exampleTextPlugin=JSON.stringify({format:'local-text/v1',name:'Count nonempty lines',version:'1.0.0',
  steps:['trim-lines','drop-empty-lines','count-lines']},null,2);

function parse(raw:string):LocalTextPlugin{
  if(typeof raw!=='string'||raw.length>2048||encoder.encode(raw).length>2048)throw bad();
  const value=parseUnambiguousLocalJson(raw,bad);
  if(!value||typeof value!=='object'||Array.isArray(value))throw bad();
  const m=value as Record<string,unknown>;
  if(Object.keys(m).sort().join(',')!=='format,name,steps,version'||m.format!=='local-text/v1'||
    typeof m.name!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9 -]{0,47}$/.test(m.name)||
    typeof m.version!=='string'||!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(m.version)||
    !Array.isArray(m.steps)||!m.steps.length||m.steps.length>4||!m.steps.every(s=>operations.includes(s)))throw bad();
  return Object.freeze({name:m.name,version:m.version,steps:Object.freeze([...m.steps] as Operation[])});
}

/** Volatile authority tied to the exact visible UI owner. The object returned
 * by review, not a name/ID from storage or a model, is required for approval. */
export class LocalTextPluginSession{
  private draft?:LocalTextPlugin;
  private enabled?:LocalTextPlugin;
  private invocation?:LocalTextInvocation;
  constructor(private readonly stillCurrent:()=>boolean){}
  private current(){
    if(!this.stillCurrent()){this.clear();throw stale();}
  }
  clear(){this.draft=undefined;this.enabled=undefined;this.invocation=undefined;}
  cancelRun(){this.invocation=undefined;}
  review(source:string){
    this.clear();this.current();const draft=parse(source);this.current();this.draft=draft;return draft;
  }
  enable(draft:LocalTextPlugin){
    this.current();if(!draft||this.draft!==draft)throw stale();
    this.enabled=draft;this.draft=undefined;
  }
  prepare(plugin:LocalTextPlugin,input:string):LocalTextInvocation{
    this.cancelRun();this.current();if(!plugin||this.enabled!==plugin)throw stale();
    if(typeof input!=='string'||input.length>4096||encoder.encode(input).length>4096||uncertain.test(input))
      throw Error('Enter plain text of at most 4 KiB. Use LF line breaks and no control or direction-changing characters.');
    this.invocation=Object.freeze({plugin,input});return this.invocation;
  }
  transfer(approved:LocalTextInvocation):TransferredPluginInput{
    this.current();if(!approved||approved!==this.invocation||approved.plugin!==this.enabled)throw stale();
    this.invocation=undefined;const copy=Object.freeze({plugin:approved.plugin,input:approved.input});
    staged.set(copy,false);return copy;
  }
  run(approved:LocalTextInvocation):string{
    this.current();
    if(!approved||this.invocation!==approved||approved.plugin!==this.enabled)throw stale();
    this.invocation=undefined;
    const text=applyLocally(approved);
    this.current();return text;
  }
}

export type TransferredPluginInput=Readonly<{plugin:LocalTextPlugin;input:string}>;
const staged=new WeakMap<TransferredPluginInput,boolean>();
export function isTransferredPluginInput(item:TransferredPluginInput){return staged.has(item);}
export function useTransferredPluginInput(item:TransferredPluginInput):string{
  if(staged.get(item)!==false)throw stale();staged.set(item,true);return applyLocally(item);
}
function applyLocally(approved:LocalTextInvocation):string{
    let text=approved.input;
    for(const step of approved.plugin.steps){
      switch(step){
        case 'trim-lines': text=text.split('\n').map(line=>line.trim()).join('\n');break;
        case 'drop-empty-lines': text=text.split('\n').filter(line=>line.trim().length>0).join('\n');break;
        case 'count-lines': text=String(text===''?0:text.split('\n').length);break;
        case 'count-words': text=String(text.trim()===''?0:text.trim().split(/\s+/u).length);break;
      }
    }
    return text;
}
