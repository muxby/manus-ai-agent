import { requestedHtmlVerbatimFile, requestedTextVerbatimFile, supportsPlainTextVerbatimName } from '../agent-core/htmlVerbatimReport';
import { composerTextOnly } from '../agent-core/textOnly';
import { selectTeam } from '../agent-core/reviewTeam';
import { isHtmlAttachment, mergeAttachmentSelection } from '../tools/attachments';
import type { ComposerDraftSnapshot } from './composerDrafts';

export const exactAttachmentSelectionRequired = 'An exact attachment report needs only the named file selected. Reattach that file alone or edit the request. Your draft is unchanged.';

// Match the runtime's existing exact-report objective and selection check,
// before consuming the draft. No file contents, recipient or grants are
// involved; the runner and Agent still verify the actual bound selection.
export function exactAttachmentSelectionProblem(files:readonly File[],objective:string,textOnly:boolean):string|undefined {
  if(textOnly)return;
  const task=selectTeam(objective).objective;
  const htmlName=requestedHtmlVerbatimFile(task),textName=requestedTextVerbatimFile(task);
  const name=htmlName??textName;
  if(!name)return; // Ordinary reads and the separate unsupported JSON path are unchanged.
  if(files.length!==1)return exactAttachmentSelectionRequired;
  const file=files[0];
  if(file.name!==name || (textName ? isHtmlAttachment(file) : !isHtmlAttachment(file)||file.type!=='text/html'))
    return exactAttachmentSelectionRequired;
}

// Metadata only. Reuse the selection and exact objective contracts rather
// than invent a new request syntax or a wider set of supported files.
export function exactAttachmentDraftRequest(
  files: readonly File[], draft: ComposerDraftSnapshot, provider: unknown, noteSelected: boolean, mode: string,
): string | undefined {
  if (draft.text !== '' || draft.issue || provider !== 'ollama' || noteSelected || files.length !== 1) return;
  const selected = mergeAttachmentSelection([], files);
  const file = files[0];
  if (selected.refused || selected.files.length !== 1 || selected.files[0] !== file || file.size === 0) return;
  const html = isHtmlAttachment(file);
  if (!html && !supportsPlainTextVerbatimName(file.name)) return;
  const request = 'Use Attachments.readText on the selected file ' + file.name + '. Reply with only the exact '
    + (html ? 'extracted plain text.' : 'UTF-8 text.');
  const parsed = html ? requestedHtmlVerbatimFile(request) : requestedTextVerbatimFile(request);
  // A supported filename could itself contain words such as "No tools."
  // Refuse to offer a helper if the existing composer interprets its
  // generated objective as text-only or names another file.
  if (parsed !== file.name || composerTextOnly(request, mode, true)) return;
  return request;
}
