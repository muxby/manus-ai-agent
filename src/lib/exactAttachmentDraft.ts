import { requestedHtmlVerbatimFile, requestedTextVerbatimFile, supportsPlainTextVerbatimName } from '../agent-core/htmlVerbatimReport';
import { composerTextOnly } from '../agent-core/textOnly';
import { isHtmlAttachment, mergeAttachmentSelection } from '../tools/attachments';
import type { ComposerDraftSnapshot } from './composerDrafts';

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
