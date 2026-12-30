import type {ParallelTextKind} from '../../lib/workflowPureText';
import type {TextDiamond} from './selectedTextTopology';

type Op=Readonly<{id:string;name:string;parents:readonly Readonly<{nodeId:string}>[];when?:string}>;
export type TextWorkerBatch=Readonly<{first:string;second:string;firstKind:ParallelTextKind;secondKind:ParallelTextKind}>;
const names=new Map<string,ParallelTextKind>([['Workflow.normalizeWhitespace','NormalizeWhitespace'],
  ['Workflow.trimNonblankLines','TrimNonblankLines'],['Workflow.deduplicateLines','DeduplicateLines']]);
function pure(op:Op){return !op.when&&op.parents.length===1?names.get(op.name):undefined;}

/** The ordinary compiler is authoritative for graph validity/limits. Schedule
 * only its emitted primitive operations. Every group reads earlier published
 * dependants; no speculative effect, unchosen arm or arbitrary worker code.
 * One bounded group at a time, at most two ready local pure transforms per
 * group. Non-worker steps keep their own registry execution and fresh review.
 */
export function readyTextFrontier<T extends Op>(root:string,ops:readonly T[],diamonds:readonly TextDiamond[]):
 Readonly<{steps:readonly T[];batches:readonly TextWorkerBatch[]}>|undefined{
  if(!root||ops.length>6)return;
  const pending=new Map(ops.map(op=>[op.id,op])),done=new Set([root]),steps:T[]=[],batches:TextWorkerBatch[]=[];
  if(pending.size!==ops.length||pending.has(root))return;
  while(pending.size){
    const ready=[...pending.values()].filter(op=>op.parents.length&&op.parents.every(p=>done.has(p.nodeId)));
    const anchor=ready[0];if(!anchor)return;
    let first=anchor,second:T|undefined;
    const kind=pure(anchor);
    if(kind){
      // Preserve an explicit First/Second port preference for an immediate
      // visible diamond; otherwise use compiler order (stable node IDs).
      const d=diamonds.find(d=>d.first===anchor.id||d.second===anchor.id);
      const a=d&&ready.find(op=>op.id===d.first),b=d&&ready.find(op=>op.id===d.second);
      if(a&&b&&pure(a)&&pure(b)&&pure(a)!==pure(b)){first=a;second=b;}
      else second=ready.find(op=>op!==first&&pure(op)&&pure(op)!==kind);
    }
    if(second)batches.push(Object.freeze({first:first.id,second:second.id,firstKind:pure(first)!,secondKind:pure(second)!}));
    for(const op of second?[first,second]:[first]){steps.push(op);pending.delete(op.id);done.add(op.id);}
  }
  return Object.freeze({steps:Object.freeze(steps),batches:Object.freeze(batches)});
}
