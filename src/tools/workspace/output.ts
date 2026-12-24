import { isTauri } from '@tauri-apps/api/core';
import { invoke } from '../../lib/ipc';
import type { Tool, ToolContext, ToolResult } from '../types';

type OutputGrant = { readonly sessionId: string; readonly id: string; readonly target: string };
export type NewTextProposal = { readonly name: string; readonly text: string };
export const OUTPUT_MAX_BYTES = 4096;
// Keep this limit aligned with workspace_scope.rs. A separator and a maximum
// 64-character .txt basename must fit in the destination preview.
export const OUTPUT_MAX_FOLDER_UTF16 = 4096 - 65;
export const OUTPUT_BROWSE_START_MAX_UTF16 = 1024;
const nativeSelectionId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ambiguousPath = /[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\uD800-\uDFFF]/u;

export function outputFolderCancelNotice(replacedSelection: boolean) {
  return replacedSelection
    ? 'No output folder selected. Changing folders disconnects the previous folder, even if you cancel.'
    : 'No output folder selected.';
}
let access: OutputGrant | undefined;
let choosing = false;
const listeners = new Set<() => void>();

function setOutputGrant(grant: OutputGrant | undefined) {
  access = grant;
  listeners.forEach(listener => listener());
}

export function subscribeOutputFolder(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getOutputFolder(sessionId: string | null) {
  return sessionId !== null && isTauri() && access?.sessionId === sessionId ? access : undefined;
}

export async function chooseOutputFolder(sessionId: string, startDirectory?: string) {
  if (!isTauri()) throw Error('Create new text files in the desktop app. This browser workspace is read-only.');
  if (choosing) throw Error('The folder picker is already open.');
  choosing = true;
  try {
    if (access) await disconnectOutputFolder(access.sessionId);
    // Optional navigation text is transient and sent only to the existing
    // native picker. It never becomes a grant or model/audit/task field.
    if (startDirectory && (startDirectory.length > OUTPUT_BROWSE_START_MAX_UTF16 || ambiguousPath.test(startDirectory))) {
      throw Error('Use an existing ordinary absolute folder, or leave Browse from folder empty.');
    }
    const args = startDirectory ? { sessionId, startDirectory } : { sessionId };
    const result = await invoke<{ id: string; target: string } | null>('workspace_pick_output', args);
    if (!result) return;
    const validId = typeof result.id === 'string' && nativeSelectionId.test(result.id);
    if (!validId || typeof result.target !== 'string' || !result.target
      || result.target.length > OUTPUT_MAX_FOLDER_UTF16 || ambiguousPath.test(result.target)) {
      // A native picker might already have installed a selection. Clear only
      // the exact returned session/ID; a stale response cannot revoke another.
      if (validId) {
        try {
          await invoke<void>('workspace_revoke_output', { sessionId, id: result.id });
        } catch {
          throw Error('No valid output folder selected. Reopen the app to clear the desktop selection.');
        }
      } else {
        throw Error('No valid output folder selected. Reopen the app to clear the desktop selection.');
      }
      throw Error('Choose a shorter output folder with a valid Unicode path and no control or directional formatting characters.');
    }
    const grant = { sessionId, id: result.id, target: result.target };
    setOutputGrant(grant);
    return grant;
  } finally {
    choosing = false;
  }
}

export async function disconnectOutputFolder(sessionId: string) {
  const grant = getOutputFolder(sessionId);
  if (!grant) return;
  setOutputGrant(undefined);
  await invoke<void>('workspace_revoke_output', { sessionId, id: grant.id });
}

export function newTextProposal(value: unknown): NewTextProposal | undefined {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 2
    || !('name' in value) || typeof value.name !== 'string'
    || !('text' in value) || typeof value.text !== 'string') return;
  const name = value.name, text = value.text;
  if (text.length > OUTPUT_MAX_BYTES || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,59}\.txt$/.test(name) || !name.endsWith('.txt')
    || /^(?:AUX|CON|NUL|PRN|CONIN|CONOUT|COM[0-9]|LPT[0-9])\./i.test(name)
    || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(text.replace(/[\r\n\t]/g, ''))
    || /[\uD800-\uDFFF]/u.test(text)
    || new TextEncoder().encode(text).length > OUTPUT_MAX_BYTES) return;
  return Object.freeze({name,text});
}

export function outputTarget(folder: OutputGrant, proposal: NewTextProposal) {
  const isWindows = /^(?:[A-Za-z]:[\\/]|\\\\)/.test(folder.target);
  const parent = isWindows ? folder.target.replace(/[\\/]+$/, '') : folder.target.replace(/\/+$/, '');
  return `${parent}${isWindows ? '\\' : '/'}${proposal.name}`;
}

function failure(error: string, errorCode?: ToolResult['errorCode']): ToolResult {
  return { success: false, output: null, error, errorCode, duration_ms: 0 };
}

export async function commitNewText(
  folder: OutputGrant, proposal: NewTextProposal, context: ToolContext,
): Promise<ToolResult> {
  if (!context.runId || context.signal.aborted || getOutputFolder(context.sessionId) !== folder) {
    return failure('No output folder access for this task.');
  }
  try {
    const result = await invoke<{ created: boolean; bytes: number }>('workspace_create_new_text', {
      sessionId: context.sessionId, runId: context.runId, id: folder.id, name: proposal.name, text: proposal.text,
    });
    if (result?.created === false) return failure('Native confirmation was not granted. No file was created.', 'permission_denied');
    if (result?.created !== true || result.bytes !== new TextEncoder().encode(proposal.text).length) {
      return failure('No verified creation receipt was returned. Check the selected folder before retrying.');
    }
    // Don't send the user's absolute path or entire text back in the observation.
    return { success:true, output:{name:proposal.name,bytes:result.bytes}, duration_ms:0 };
  } catch (err) {
    return failure(typeof err === 'string' ? err : err instanceof Error ? err.message : 'Desktop file creation failed.');
  }
}

export const CreateWorkspaceTextTool: Tool = {
  name: 'Workspace.createText',
  category: 'FileSystem',
  requiresConfirmation: true,
  isDestructive: false,
  description: 'Create one new .txt file in the output folder chosen in the desktop app. Only simple file names, never paths; no existing files can be replaced. Maximum 4 KiB. Show the user the exact text and require approval.',
  schema: { type:'object', properties:{name:{type:'string'},text:{type:'string'}}, required:['name','text'],
    additionalProperties:false },
  async execute() {
    return failure('File creation requires the interactive permission flow.');
  },
};
