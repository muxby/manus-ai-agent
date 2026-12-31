// A data-only plugin format. It dispatches only to these built-in pure text
// operations; it never imports code, accesses hosts/files, or registers tools.
import {parseUnambiguousLocalJson} from '../../lib/unambiguousLocalJson';

const operations=['trim-lines','drop-empty-lines','count-words','count-lines'] as const;
type Operation=(typeof operations)[number];
export type LocalTextPlugin=Readonly<{name:string;version:string;steps:readonly Operation[]}>;
export type LocalTextInvocation=Readonly<{plugin:LocalTextPlugin;input:string}>;
const encoder=new TextEncoder();
const bad=()=>Error('Use a local-text/v1 recipe with a name, version, and one to four supported steps. No other fields or executable code are allowed.');
const uncertain=/[\x00-\x08\x0b-\x1f\x7f-\x9f\p{Cf}\u2028\u2029\uD800-\uDFFF]/u;

export const exampleTextPlugin=JSON.stringify({format:'local-text/v1',name:'Count nonempty lines',version:'1.0.0',
  steps:['trim-lines','drop-empty-lines','count-lines']},null,2);

export function parseLocalTextRecipe(raw:string):LocalTextPlugin{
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

export function validateLocalTextInput(input:string){
  if(typeof input!=='string'||input.length>4096||encoder.encode(input).length>4096||uncertain.test(input))
    throw Error('Enter plain text of at most 4 KiB. Use LF line breaks and no control or direction-changing characters.');
}
export function canonicalLocalTextRecipe(plugin:LocalTextPlugin){return JSON.stringify({format:'local-text/v1',name:plugin.name,version:plugin.version,steps:plugin.steps});}
export function applyLocalTextRecipe(approved:LocalTextInvocation):string{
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
