/**
 * Bounded, local latent semantic indexing (truncated SVD of a TF–IDF matrix).
 * Terms are dictionary keys, never hashed into unrelated buckets. The basis is
 * learned only from this caller's small source corpus; no downloads, pre-trained
 * language model, shared vocabulary or cross-session state are involved.
 */
const stop = new Set('a an and are as at be by do for from had has have how i in is it my of on or our that the this to was we what which with you'.split(' '));
function terms(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const token of text.slice(0, 4096).normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu)?.slice(0, 192) ?? []) {
    if (token.length > 64 || stop.has(token)) continue;
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return counts;
}
function dot(a: Map<string, number>, b: Map<string, number>): number {
  let sum = 0;
  for (const [key, weight] of a) sum += weight * (b.get(key) ?? 0);
  return sum;
}
// Cyclic Jacobi diagonalization of a symmetric document Gram matrix (n ≤ 16).
function components(gram: number[][]) {
  const n = gram.length;
  const vectors: number[][] = Array.from({length:n}, (_,i) => Array.from({length:n}, (_,j) => Number(i === j)));
  for (let sweep = 0; sweep < 20; sweep++) {
    let changed = false;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const cross = gram[i][j];
      if (Math.abs(cross) < 1e-10) continue;
      changed = true;
      const angle = 0.5 * Math.atan2(2 * cross, gram[j][j] - gram[i][i]);
      const c = Math.cos(angle), s = Math.sin(angle);
      const left = gram[i][i], right = gram[j][j];
      gram[i][i] = c*c*left - 2*s*c*cross + s*s*right;
      gram[j][j] = s*s*left + 2*s*c*cross + c*c*right;
      gram[i][j] = gram[j][i] = 0;
      for (let k = 0; k < n; k++) {
        if (k !== i && k !== j) {
          const a = gram[k][i], b = gram[k][j];
          gram[k][i] = gram[i][k] = c*a - s*b;
          gram[k][j] = gram[j][k] = s*a + c*b;
        }
        const a = vectors[k][i], b = vectors[k][j];
        vectors[k][i] = c*a - s*b; vectors[k][j] = s*a + c*b;
      }
    }
    if (!changed) break;
  }
  return gram.map((row, i) => ({variance:row[i], axis:vectors.map(v => v[i])}))
    .filter(c => c.variance > 1e-8).sort((a,b) => b.variance-a.variance)
    .slice(0, Math.min(6, Math.max(1, Math.ceil(n / 2))));
}
export const MAX_LATENT_DOCUMENTS = 16;
export interface LocalLatentIndex {
  readonly dimension:number;
  readonly embed:(query:string)=>Float32Array;
  readonly rank:(query:string)=>{index:number;score:number}[];
}
export function fitLocalLatentIndex(documents: readonly string[]): LocalLatentIndex|undefined {
  const n = documents.length;
  if (!n || n > MAX_LATENT_DOCUMENTS || documents.some(d=>typeof d!=='string')) return;
  const rows = documents.map(terms), frequency = new Map<string, number>();
  for (const row of rows) for (const term of row.keys()) frequency.set(term, (frequency.get(term) ?? 0) + 1);
  const normalize = (row: Map<string, number>) => {
    for (const [term, count] of row) {
      const df = frequency.get(term);
      if (!df) { row.delete(term); continue; }
      row.set(term, (1 + Math.log(count)) * (1 + Math.log((1+n)/(1+df))));
    }
    const norm = Math.sqrt(dot(row, row));
    if (norm > 0) for (const [term, value] of row) row.set(term, value / norm);
    return row;
  };
  rows.forEach(normalize);
  const basis = components(rows.map(a => rows.map(b => dot(a,b))));
  if (!basis.length) return;
  const project=(query:string)=>{
    const q=normalize(terms(query)), overlaps=rows.map(row=>dot(row,q));
    const coords=basis.map(({axis,variance})=>axis.reduce((sum,v,i)=>sum+v*overlaps[i],0)/Math.sqrt(variance));
    return {seen:q.size>0,overlaps,coords};
  };
  const documentVectors=rows.map((_,index)=>basis.map(({axis,variance})=>axis[index]*Math.sqrt(variance)));
  return Object.freeze({
    dimension:basis.length,
    embed:(query:string)=>Float32Array.from(project(query).coords),
    rank:(query:string)=>{
      const {seen,overlaps,coords}=project(query),qNorm=Math.hypot(...coords);
      if(!seen)return [];
      return documentVectors.map((dv,index)=>{
        const norm=Math.hypot(...dv)*qNorm;
        const semantic=norm>1e-8?Math.min(1,Math.max(0,dv.reduce((sum,v,k)=>sum+v*coords[k],0)/norm)):0;
        return {index,score:.7*semantic+.3*overlaps[index]};
      }).filter(r=>r.score>=.18).sort((a,b)=>b.score-a.score||a.index-b.index);
    }
  });
}
export function localLatentRanks(documents: readonly string[], query: string): {index:number;score:number}[] {
  return fitLocalLatentIndex(documents)?.rank(query) ?? [];
}
