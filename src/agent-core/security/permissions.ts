


import { ToolPermission } from '../../db/schema';
import { EventEmitter } from 'eventemitter3';

export type PermissionScope = 'always' | 'session' | 'once';

export interface PermissionRequest {
  toolName: string;
  category: string;
  actionDescription: string;
  signal?: AbortSignal;
  onceOnly?: boolean;
  preview?: { kind?: 'file'; owner?:string; target: string; content: string; followup: string } | { kind: 'utility'; content: string } | { kind: 'note'; content: string } | { kind: 'attachment'; content: string } | { kind: 'workflow-review'; content: string } | { kind: 'workflow-split'; content: string } | { kind: 'workflow-parallel'; phase: 'first' | 'second' | 'join'; content: string } | { kind: 'workflow-line-iteration'; phase: 'line' | 'join'; content: string } | { kind: 'workspace-literal-search'; owner: string; content: string } | {kind:'agent-workflow';owner:string;content:string} | {kind:'agent-mcp';owner:string;content:string} | {kind:'agent-document';owner:string;content:string}|{kind:'agent-plugin';owner:string;content:string};
}

export type PermissionResponse = {
  granted: boolean;
  scope: PermissionScope;
};

/** Permission callbacks are input, even when supplied by a trusted UI.
 * Validate own data descriptors once instead of invoking getters or copying
 * a later value after validation. A malformed response is not consent. */
function snapshotPermissionResponse(response: unknown, onceOnly: boolean): PermissionResponse | undefined {
  if (!response || typeof response !== 'object') return;
  const prototype=Object.getPrototypeOf(response);
  if (prototype!==Object.prototype && prototype!==null) return;
  if (onceOnly) {
    const keys=Reflect.ownKeys(response);
    if (keys.length!==2 || !keys.includes('granted') || !keys.includes('scope')) return;
  }
  const grantedField=Object.getOwnPropertyDescriptor(response,'granted');
  const scopeField=Object.getOwnPropertyDescriptor(response,'scope');
  if (!grantedField?.enumerable || !scopeField?.enumerable ||
      !Object.hasOwn(grantedField,'value') || !Object.hasOwn(scopeField,'value')) return;
  const granted:unknown=grantedField.value,scope:unknown=scopeField.value;
  if (typeof granted!=='boolean' || (scope!=='once' && scope!=='session' && scope!=='always') ||
      (onceOnly && scope!=='once')) return;
  return {granted,scope};
}

// Only this new workspace search lane requires an immutable, exact
// displayed-input receipt. Preserve existing permission requests unchanged.
function exactLiteralPermissionRequest(toolName:string,category:string,actionDescription:string,signal:AbortSignal|undefined,
  onceOnly:boolean,preview:PermissionRequest['preview']):PermissionRequest|undefined {
  try {
    if(toolName!=='Workspace.findLiteralLines'||category!=='workspace:find-literal-lines'||onceOnly!==true||
      !(signal instanceof AbortSignal)||signal.aborted||typeof actionDescription!=='string'||!actionDescription||
      actionDescription.length>4096||!preview||typeof preview!=='object'||
      ![Object.prototype,null].includes(Object.getPrototypeOf(preview))||Reflect.ownKeys(preview).length!==3)return;
    const read=(key:string)=>{
      const d=Object.getOwnPropertyDescriptor(preview,key);
      return d?.enumerable&&Object.hasOwn(d,'value')?d.value:undefined;
    };
    const kind=read('kind'),owner=read('owner'),content=read('content');
    if(kind!=='workspace-literal-search'||typeof owner!=='string'||!owner||owner.length>256||
      /[\p{Cc}\p{Cf}\u2028\u2029\uD800-\uDFFF]/u.test(owner)||typeof content!=='string'||!content||
      content.length>8192||signal.aborted)return;
    return Object.freeze({toolName,category,actionDescription,signal,onceOnly:true,
      preview:Object.freeze({kind,owner,content})});
  }catch{return;}
}

// The explicit agent preset route always carries an immutable exact plan
// or current step review. It is not a reusable manual/tool approval.
const agentWorkflowStepNames=new Set(['Workflow.normalizeWhitespace','Workflow.trimNonblankLines','Workflow.deduplicateLines',
  'Workflow.reviewText','Workflow.filterLines','Utility.slugify','Utility.wordCount',
  'Workflow.containsLiteral','Workflow.appendRepeatCopy','Workflow.splitFirstLine','Workflow.joinText']);
function exactAgentWorkflowRequest(toolName:string,category:string,actionDescription:string,signal:AbortSignal|undefined,
  onceOnly:boolean,preview:PermissionRequest['preview']):PermissionRequest|undefined{
  try{
    const mcp=toolName==='MCP.callSelectedLocal'&&(category==='agent-mcp:call'||category==='agent-mcp:transfer');
    const documentRead=toolName==='Browser.readSelectedDocument'&&(category==='agent-document:read'||category==='agent-document:transfer');
    const plugin=toolName==='Plugin.runSelectedRecipe'&&category==='agent-plugin:run';
    if(!(mcp||documentRead||plugin||category==='agent-workflow:plan'&&toolName==='Workflow.runTextPreset'||category==='agent-workflow:step'&&agentWorkflowStepNames.has(toolName))||
      onceOnly!==true||!(signal instanceof AbortSignal)||signal.aborted||typeof actionDescription!=='string'||!actionDescription||actionDescription.length>512||
      !preview||![Object.prototype,null].includes(Object.getPrototypeOf(preview))||Reflect.ownKeys(preview).length!==3)return;
    const read=(key:string)=>{const d=Object.getOwnPropertyDescriptor(preview,key);return d?.enumerable&&Object.hasOwn(d,'value')?d.value:undefined;};
    const kind=read('kind'),owner=read('owner'),content=read('content');
    if(kind!==(mcp?'agent-mcp':documentRead?'agent-document':plugin?'agent-plugin':'agent-workflow')||typeof owner!=='string'||!owner||owner.length>256||/[\p{Cc}\p{Cf}\u2028\u2029\uD800-\uDFFF]/u.test(owner)||
      typeof content!=='string'||!content||content.length>(mcp||documentRead||plugin?16384:8192)||signal.aborted)return;
    if(kind!=='agent-workflow'&&kind!=='agent-mcp'&&kind!=='agent-document'&&kind!=='agent-plugin')return;
    return Object.freeze({toolName,category,actionDescription,signal,onceOnly:true,preview:Object.freeze({kind,owner,content})});
  }catch{return;}
}

// Native creation has an independent Yes barrier. Its first approval
// still must be for the exact target and whole text the renderer reviewed.
function exactFilePermissionRequest(toolName:string,category:string,actionDescription:string,signal:AbortSignal|undefined,
  onceOnly:boolean,preview:PermissionRequest['preview']):PermissionRequest|undefined{
  try{
    if(toolName!=='Workspace.createText'||category!=='workspace:new-text'||onceOnly!==true||
      !(signal instanceof AbortSignal)||signal.aborted||typeof actionDescription!=='string'||!actionDescription||actionDescription.length>4096||!preview||typeof preview!=='object'||
      ![Object.prototype,null].includes(Object.getPrototypeOf(preview)))return;
    const keys=Reflect.ownKeys(preview);
    if(keys.length!==4&&keys.length!==5||keys.some(key=>typeof key!=='string'||!['kind','owner','target','content','followup'].includes(key)))return;
    const read=(key:string)=>{
      const d=Object.getOwnPropertyDescriptor(preview,key);
      return d?.enumerable&&Object.hasOwn(d,'value')?d.value:undefined;
    };
    const owner=read('owner'),target=read('target'),content=read('content'),followup=read('followup'),kind=read('kind');
    if(keys.length===5&&kind!=='file'||keys.length===4&&kind!==undefined||typeof owner!=='string'||!owner||owner.length>128||
      /[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\uD800-\uDFFF]/u.test(owner)||
      typeof target!=='string'||!target||target.length>4096||
      /[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\uD800-\uDFFF]/u.test(target)||
      typeof content!=='string'||content.length>4096||new TextEncoder().encode(content).length>4096||
      typeof followup!=='string'||!followup||followup.length>1024||signal?.aborted)return;
    const exact=Object.freeze({owner,target,content,followup,...(kind==='file'?{kind:'file' as const}:{})});
    return Object.freeze({toolName,category,actionDescription,signal,onceOnly:true,preview:exact});
  }catch{return;}
}

// In-memory representation for the UI simulation
export class PermissionManager extends EventEmitter {
  private permissions: Map<string, ToolPermission> = new Map();
  private sessionGrantedCategories: Set<string> = new Set();

  constructor() {
    super();
    // Pre-populate some defaults
    this.addPermission({
      id: crypto.randomUUID(),
      tool_category: 'network:allowlist',
      granted: true,
      granted_at: Date.now(),
      scope: 'always'
    });
  }

  // Hook for UI to listen and present the dialog
  // Event: 'request' (req: PermissionRequest, callback: (res: PermissionResponse) => void)

  async checkPermission(toolName: string, category: string, actionDescription: string, signal?: AbortSignal, onceOnly = false, preview?: PermissionRequest['preview']): Promise<boolean> {
    if (signal?.aborted) return false;
    const literalLane=toolName==='Workspace.findLiteralLines'||category==='workspace:find-literal-lines';
    const exactLiteralRequest=literalLane?exactLiteralPermissionRequest(toolName,category,actionDescription,signal,onceOnly,preview):undefined;
    if(literalLane&&!exactLiteralRequest)return false;
    const agentWorkflowLane=toolName==='Workflow.runTextPreset'||category.startsWith('agent-workflow:')||preview?.kind==='agent-workflow'||toolName==='MCP.callSelectedLocal'||category.startsWith('agent-mcp:')||preview?.kind==='agent-mcp'||toolName==='Browser.readSelectedDocument'||category.startsWith('agent-document:')||preview?.kind==='agent-document'||toolName==='Plugin.runSelectedRecipe'||category.startsWith('agent-plugin:')||preview?.kind==='agent-plugin';
    const exactAgentWorkflow=agentWorkflowLane?exactAgentWorkflowRequest(toolName,category,actionDescription,signal,onceOnly,preview):undefined;
    if(agentWorkflowLane&&!exactAgentWorkflow)return false;
    const fileLane=toolName==='Workspace.createText'||category==='workspace:new-text';
    const exactFileRequest=fileLane?exactFilePermissionRequest(toolName,category,actionDescription,signal,onceOnly,preview):undefined;
    if(fileLane&&!exactFileRequest)return false;
    // 1. Check if 'always' granted
    const existing = Array.from(this.permissions.values()).find(
      p => p.tool_category === category && p.scope === 'always'
    );

    if (existing && !onceOnly) {
      return existing.granted;
    }

    // 2. Check if 'session' granted
    if (!onceOnly && this.sessionGrantedCategories.has(category)) {
      return true;
    }

    // 3. Ask the UI. Missing or broken prompt handlers must deny, not hang.
    return new Promise((resolve) => {
      const denied: PermissionResponse = { granted: false, scope: 'once' };
      let dispatching = true;
      let settled = false;
      let firstResponse: PermissionResponse | undefined;
      let inspectingResponse = false;
      let responseReentered = false;

      const finish = (response: PermissionResponse) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        const { granted, scope } = signal?.aborted || (onceOnly && response.scope!=='once') ? denied : response;
        if (!onceOnly && (scope === 'always' || scope === 'session')) {
          const id = crypto.randomUUID();
          try {
            this.addPermission({
              id,
              tool_category: category,
              granted,
              granted_at: Date.now(),
              scope,
            });
          } catch {
            this.permissions.delete(id);
            resolve(false);
            return;
          }
          if (scope === 'session' && granted && this.permissions.has(id)) {
            this.sessionGrantedCategories.add(category);
          }
        }
        resolve(granted);
      };

      const respond = (res: PermissionResponse) => {
        if (settled) return;
        // Mark the first attempt before any structural access. A proxy trap
        // can re-enter a callback, throw, or synchronously cancel the run.
        // No nested response can grant consent or replace the first attempt.
        if (inspectingResponse) { responseReentered = true; return; }
        if (firstResponse) return;
        firstResponse = denied;
        inspectingResponse = true;
        try {
          const snapshot = snapshotPermissionResponse(res, onceOnly);
          if (snapshot && !responseReentered) firstResponse = snapshot;
        } catch {
          // Malformed structural input cannot throw out of an async UI
          // callback or leave a permission promise waiting indefinitely.
        } finally {
          inspectingResponse = false;
        }
        // Defer synchronous replies until the prompt was dispatched successfully.
        if (!dispatching) finish(firstResponse);
      };

      const onAbort = () => finish(denied);
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) { finish(denied); return; }

      let presented = false;
      try {
        // This new fixed manual operation carries a literal immutable review.
        // Do not let a listener replace its preview after the operation is
        // planned. Keep all prior permission request shapes unchanged.
        const request:PermissionRequest=exactLiteralRequest??exactFileRequest??exactAgentWorkflow??(preview?.kind==='workflow-line-iteration'
          ?Object.freeze({toolName,category,actionDescription,signal,onceOnly,preview:Object.freeze({...preview})})
          :{toolName,category,actionDescription,signal,onceOnly,preview});
        presented = this.emit('request',request,respond);
      } catch {
        // A broken handler cannot grant permission or keep the request pending.
      }
      dispatching = false;

      if (!presented) finish(denied);
      else if (firstResponse) finish(firstResponse);
    });
  }

  addPermission(perm: ToolPermission) {
    this.permissions.set(perm.id, perm);
    this.emit('updated', Array.from(this.permissions.values()));
  }

  getPermissions(): ToolPermission[] {
    return Array.from(this.permissions.values());
  }

  revokePermission(id: string) {
    const perm = this.permissions.get(id);
    if (perm) {
      if (perm.scope === 'session') {
         this.sessionGrantedCategories.delete(perm.tool_category);
      }
      this.permissions.delete(id);
      this.emit('updated', Array.from(this.permissions.values()));
    }
  }
}

export const permissionManager = new PermissionManager();

