import {requestedWorkspaceLiteralCount} from '../agent-core/workspaceLiteralCount';
import {composerTextOnly} from '../agent-core/textOnly';
import {resolveOllamaEndpointChoice,selectedOllamaTag} from '../providers/localOllama';

export const MAX_WORKSPACE_COUNT_LITERAL_UNITS=128;
export const workspaceCountDraftProblem='Enter nonblank ordinary single-line literal text (up to 128 UTF-16 units and 256 UTF-8 bytes).';
export const workspaceCountDraftNeedsEmpty='The exact count request requires an empty, successfully saved draft, local Ollama, and no selected attachment or note. Your current draft is unchanged.';

// Build only the existing closed objective. The parser is the authoritative
// grammar, and the composer must not reinterpret its JSON text as /text.
export function workspaceCountDraftObjective(path:unknown,literal:unknown):string|undefined{
  if(typeof path!=='string'||typeof literal!=='string'||!path||path.length>512||
    path.split('/').some(part=>!part||part.startsWith('.')||part.length>255||/[\\:]/.test(part))||
    literal.length>MAX_WORKSPACE_COUNT_LITERAL_UNITS)return;
  try{
    const text='Use Workspace.findLiteralLines with arguments: '+JSON.stringify({path,literal})+'. Reply with only the exact matching-line count.';
    const parsed=requestedWorkspaceLiteralCount(text);
    return parsed&&parsed.path===path&&parsed.literal===literal&&!composerTextOnly(text,'Auto',false)?text:undefined;
  }catch{return;}
}

export type WorkspaceCountPreference=Readonly<{model:string;endpoint:string}>;
// Passive configured preference, not a catalog check or proof of inference
// locality. The ordinary runner still verifies the saved recipient and model.
export function workspaceCountPreference(provider:unknown,model:unknown,bound:unknown,legacy:unknown):WorkspaceCountPreference|undefined{
  if(provider!=='ollama')return;
  const tag=selectedOllamaTag(model),endpoint=resolveOllamaEndpointChoice(bound,legacy);
  if(!tag||/(?::cloud|-cloud)$/i.test(tag)||!endpoint.ok)return;
  return Object.freeze({model:tag,endpoint:endpoint.endpoint});
}
export const sameWorkspaceCountPreference=(a:WorkspaceCountPreference|undefined,b:WorkspaceCountPreference|undefined)=>
  !!a&&!!b&&a.model===b.model&&a.endpoint===b.endpoint;
