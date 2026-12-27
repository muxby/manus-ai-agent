// Pure functions shared by ordinary manual workflow tools and the dedicated
// parallel worker. No registry, platform, provider, storage or network imports.
export const MAX_WORKFLOW_INPUT = 8_192;
export const MAX_PARALLEL_INPUT = Math.floor((MAX_WORKFLOW_INPUT - 1) / 2);
export const PARALLEL_TEXT_KINDS = ['NormalizeWhitespace','TrimNonblankLines','DeduplicateLines'] as const;
export type ParallelTextKind = (typeof PARALLEL_TEXT_KINDS)[number];

export function isParallelTextKind(value: unknown): value is ParallelTextKind {
  return PARALLEL_TEXT_KINDS.some(kind => kind === value);
}
export function validParallelWorkerText(value:unknown):value is string {
  return typeof value==='string'&&value.length<=MAX_PARALLEL_INPUT&&!!value.trim();
}
export function normalizeWorkflowWhitespace(text:string):string {
  return text.trim().replace(/\s+/gu,' ');
}
const lines=(text:string)=>text.split(/\r\n?|\n/u);
export function trimWorkflowNonblankLines(text:string):string {
  return lines(text).map(line=>line.trim()).filter(line=>line.length>0).join('\n');
}
export function deduplicateWorkflowLines(text:string):string {
  return [...new Set(lines(text))].join('\n');
}
export function runParallelPureText(kind:ParallelTextKind,text:string):string {
  switch(kind){
    case 'NormalizeWhitespace':return normalizeWorkflowWhitespace(text);
    case 'TrimNonblankLines':return trimWorkflowNonblankLines(text);
    case 'DeduplicateLines':return deduplicateWorkflowLines(text);
    default:throw Error('Unsupported parallel text operation.');
  }
}
