import { parseUnambiguousLocalJson } from '../lib/unambiguousLocalJson';

export type TeamTool = 'Utility.wordCount' | 'Utility.slugify';
export type Assignment = Readonly<{ title:string; task:string; tool: TeamTool | null; literal:string | null }>;
export type Plan = Readonly<{mode:'solo'|'team'; assignments:readonly Assignment[]}>;
const bad = () => new Error('Invalid team response.');
function record(x:unknown, keys:readonly string[]): x is Record<string,unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x) &&
    Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x,k));
}
function plain(x:unknown, limit:number):x is string {
  return typeof x==='string' && x.length<=limit && new TextEncoder().encode(x).length<=limit &&
    !!x.trim() && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(x);
}
function parse(raw:string, max:number):unknown {
  if(typeof raw!=='string' || raw.length>max || new TextEncoder().encode(raw).length>max) throw bad();
  return parseUnambiguousLocalJson(raw,bad);
}
export function readPlan(raw:string):Plan {
  const x=parse(raw,8192);
  if (!record(x,['mode','assignments']) || (x.mode!=='solo' && x.mode!=='team') ||
    !Array.isArray(x.assignments) || x.assignments.length<1 ||
    x.assignments.length>(x.mode==='solo'?1:2)) throw bad();
  const titles=new Set<string>(), jobs=new Set<string>();
  const assignments=x.assignments.map((a:unknown):Assignment=>{
    if(!record(a,['title','task','tools','literalText']) || !plain(a.title,80) ||
      !plain(a.task,1024) || !Array.isArray(a.tools) || a.tools.length>1) throw bad();
    const tool=a.tools[0]??null;
    if(!a.tools.length ? x.mode!=='solo'||a.literalText!==null :
      (tool!=='Utility.wordCount' && tool!=='Utility.slugify') || !plain(a.literalText,1024)) throw bad();
    const key=a.title.normalize('NFKC').trim().toLowerCase();
    const job=JSON.stringify([a.task,tool,a.literalText]);
    if(titles.has(key)||jobs.has(job)) throw bad();
    titles.add(key); jobs.add(job);
    return Object.freeze({title:a.title,task:a.task,tool,literal:a.literalText as string|null});
  });
  return Object.freeze({mode:x.mode,assignments:Object.freeze(assignments)});
}
export function checkProposal(raw:string, a:Assignment):void {
  const x=parse(raw,4096);
  if(!a.tool || !record(x,['kind','tool','text']) || x.kind!=='use' || x.tool!==a.tool || x.text!==a.literal) throw bad();
}
export function checkAnswer(raw:string, observed:string|number):void {
  const x=parse(raw,4096);
  if(!record(x,['answer']) || !Object.is(x.answer,observed)) throw bad();
}
export function readModelOnly(raw:string):string {
  const x=parse(raw,4096);
  if(!record(x,['kind','answer']) || x.kind!=='answer' || !plain(x.answer,1024)) throw bad();
  return x.answer;
}
