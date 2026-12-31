import type { AuditLog } from '../../db/schema';
import { EventEmitter } from 'eventemitter3';
import { recordDurableAudit } from '../memory/durableAudit';

export const auditLimit = 1000;
const eventNames = new Set(['tool_execution_start','tool_execution_end','network:blocked','fs:blocked']);
const actorNames = new Set(['agent','manual-workflow','user','system']);
// Unrecognized/plugin-provided names are intentionally not copied into a public report.
const toolNames = new Set([
  'Workflow.reviewText','Workflow.splitFirstLine','Workflow.normalizeWhitespace','Workflow.trimNonblankLines','Workflow.deduplicateLines','Workflow.filterLines','Workflow.containsLiteral','Workflow.appendRepeatCopy','Workflow.joinText','Workspace.listFiles','Workspace.readText','Workspace.readLines','Workspace.findLiteralLines','Workspace.createText','Attachments.readText','Memory.readNote','Workflow.runTextPreset','MCP.callSelectedLocal','Browser.readSelectedDocument','Plugin.runSelectedRecipe',
  ...['wordCount','slugify','prettyJson','validateJson','base64Encode','base64Decode','textDiff','textTruncate','htmlToText',
    'textHash','jsonSchemaValidate','numberBaseConvert','colorConvert','urlParse','generateRandomInt','generateRandomFloat'].map(s=>'Utility.'+s)
]);

function httpOrigin(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length>8192) return;
  try {
    const u=new URL(value);
    if ((u.protocol==='https:' || u.protocol==='http:') && u.host) return u.origin;
  } catch { /* Unsupported or malformed addresses are omitted, never echoed. */ }
}
function sessionIdentifier(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  if (value==='local-text-workflow' || /^session_\d{10,16}$/.test(value) ||
      /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)) return value;
}
function metadata(entry: Omit<AuditLog,'timestamp'|'id'>): Omit<AuditLog,'timestamp'|'id'> {
  const duration=entry.details?.duration_ms;
  const reason=entry.details?.reason;
  const details: Record<string,unknown> = {};
  if (typeof duration==='number' && Number.isSafeInteger(duration) && duration>=0) details.duration_ms=duration;
  if (reason==='permission_not_granted' || reason==='cancelled') details.reason=reason;
  return {
    session_id:sessionIdentifier(entry.session_id),
    event_type:eventNames.has(entry.event_type)?entry.event_type:'other_event',
    actor:actorNames.has(entry.actor)?entry.actor:'other',
    tool_name:entry.tool_name ? (toolNames.has(entry.tool_name)?entry.tool_name:'Other tool') : undefined,
    success:typeof entry.success==='boolean'?entry.success:undefined,
    url:httpOrigin(entry.url),
    ...(Object.keys(details).length ? {details:Object.freeze(details)} : {}),
  };
}

export function auditSummary(logs: readonly AuditLog[]): string {
  const count=(event:string)=>logs.filter(l=>l.event_type===event).length;
  return [
    'MANUS LOCAL ACTIVITY SUMMARY',
    'Current app run only; counts describe recorded events, not all activity or visits.',
    'Records shown: '+logs.length,
    'Tool starts: '+count('tool_execution_start'),
    'Successful tool results: '+logs.filter(l=>l.event_type==='tool_execution_end' && l.success===true).length,
    'Failed tool results: '+logs.filter(l=>l.event_type==='tool_execution_end' && l.success===false).length,
    'Blocked network events: '+count('network:blocked'),
    'Blocked file events: '+count('fs:blocked'),
    'Distinct HTTP(S) origins recorded: '+new Set(logs.map(l=>l.url).filter(Boolean)).size,
  ].join('\n')+'\n';
}

export class AuditService extends EventEmitter {
  private logs: AuditLog[] = [];
  async writeLog(entry: Omit<AuditLog,'id'|'timestamp'>) {
    // Select fields BEFORE storing/emitting. Do not copy full URLs, file paths,
    // arbitrary metadata, payloads, hashes or unknown user-controlled labels.
    const log=Object.freeze({...metadata(entry),id:crypto.randomUUID(),timestamp:Date.now()});
    if(this.logs.length>=auditLimit) this.logs.shift();
    this.logs.push(log);
    // Optional durable retention must not make a genuine tool result fail.
    if (this === auditService) { try { recordDurableAudit(log); } catch { /* unavailable storage */ } }
    this.emit('new_log',log);
    return log;
  }
  async getLogs(): Promise<AuditLog[]> { return [...this.logs].reverse(); }
  exportToCSV(): string {
    const rows: string[][]=[['id','session_id','timestamp','event_type','actor','tool_name','success','http_origin']];
    for (const log of [...this.logs].reverse()) rows.push([log.id,log.session_id??'',new Date(log.timestamp).toISOString(),
      log.event_type,log.actor,log.tool_name??'',log.success===undefined?'':String(log.success),log.url??'']);
    const cell=(s:string)=>'"'+(/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(s)?"'":'')+s.replace(/"/g,'""')+'"';
    return rows.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
  }
}
export const auditService = new AuditService();
