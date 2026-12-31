// Pure source helpers; no storage sweeps or provider/model calls.
import { id } from './digestEnrollment';
import { DIGEST_MAX_AGE } from './digestSuppressions';
import { localOllamaEndpoint } from '../../providers/localOllama';
export const digestTime = (s: unknown): s is number => typeof s === 'number' && Number.isSafeInteger(s) && s >= 0;
/** Excerpts contain no tool permissions. IDs/epochs are retained locally only;
 * the recipient receives just role-preserving text, never provenance IDs. */
export type DigestSource = {
  task:string; questionId:string; answerId:string; asked:number; answered:number;
  question:string; answer:string;
};
export function localDigestScope(scope:unknown):scope is string {
  if(typeof scope!=='string'||scope.length>8192)return false;
  try{
    const a=JSON.parse(scope);
    return Array.isArray(a)&&a.length===5&&a[0]==='manus-recipient-v2'&&a[1]==='ollama'
      &&typeof a[2]==='string'&&a[2].length>0&&a[2].length<=256&&a[2].trim()===a[2]
      &&!/[\p{Cc}\p{Cf}\uD800-\uDFFF]/u.test(a[2])&&!/(?::cloud|-cloud)$/i.test(a[2])
      &&a[4]===''&&typeof a[3]==='string'&&localOllamaEndpoint(a[3])===a[3]&&JSON.stringify(a)===scope;
  }catch{return false;}
}
export function digestExcerpt(text:string):string {
  // Extract the first sentence, or an honest bounded prefix. Never synthesize
  // a fact, duplicate a partial surrogate, or elevate a quote to system text.
  const normalized=text.slice(0,2048).replace(/\s+/gu,' ').trim();
  const sentence=normalized.match(/^.{1,240}?[.!?。！？](?=\s|$)/u)?.[0] ?? normalized;
  if(sentence.length<=220)return sentence;
  return sentence.slice(0,219).replace(/[\uD800-\uDBFF]$/,'')+'…';
}
export function validDigestSource(row:DigestSource, now:number):boolean {
  return !!row && id(row.task) && id(row.questionId) && id(row.answerId) && row.questionId!==row.answerId
    && digestTime(row.asked) && digestTime(row.answered) && row.asked<=row.answered && row.answered<=now
    && row.asked>now-DIGEST_MAX_AGE && typeof row.question==='string' && !!row.question && row.question.length<=220
    && typeof row.answer==='string' && !!row.answer && row.answer.length<=220;
}
