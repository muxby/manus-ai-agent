import { describe, expect, it } from 'vitest';
import { attachmentLocalRequired, attachmentSelectionRequired, attachmentSubmissionProblem, requestsAttachmentRead } from '../../src/tools/attachments';
import { composerTextOnly } from '../../src/agent-core/textOnly';
import { selectTeam } from '../../src/agent-core/reviewTeam';

const readObjective='Use Attachments.readText to read test-note.txt.';

describe('composer attachment model preflight',()=>{
  it.each(['openai','anthropic','google','unsupported','',undefined,null])('blocks selected text files with primary %s before any submission',provider=>{
    expect(attachmentSubmissionProblem(provider,1,false,'Ordinary reference task')).toBe(attachmentLocalRequired);
    expect(attachmentSubmissionProblem(provider,4,false,readObjective)).toBe(attachmentLocalRequired);
  });
  it('does not block ordinary requests or the selected loopback model class',()=>{
    expect(attachmentSubmissionProblem('openai',0,false,'Ordinary task')).toBeUndefined();
    expect(attachmentSubmissionProblem('ollama',1,false,readObjective)).toBeUndefined();
    expect(attachmentSubmissionProblem('ollama',4,false,'Ordinary reference task')).toBeUndefined();
  });
  it.each([
    readObjective, 'Please call Attachments.readText with the selected file.',
    ' RUN Attachments.readText. ', '/solo '+readObjective,
    '/review\t'+readObjective, '/PANEL\n'+readObjective,
  ])('blocks exactly the existing explicit-read objective without selection: %s',objective=>{
    expect(requestsAttachmentRead(selectTeam(objective).objective)).toBe(true);
    for(const provider of ['ollama','openai',undefined]){
      expect(attachmentSubmissionProblem(provider,0,false,objective)).toBe(attachmentSelectionRequired);
    }
    expect(attachmentSubmissionProblem('ollama',1,false,objective)).toBeUndefined();
  });
  it.each([
    '','Review the attached file references.','Explain attachment access.',
    'Explain how to use Attachments.readText.','Compare "Use Attachments.readText" in this sentence.',
    'Use Attachments.readTextOther on the selected file.',
    '/solo /review '+readObjective,
  ])('preserves ordinary or non-matching zero-file objectives: %s',objective=>{
    expect(requestsAttachmentRead(selectTeam(objective).objective)).toBe(false);
    expect(attachmentSubmissionProblem('openai',0,false,objective)).toBeUndefined();
    expect(attachmentSubmissionProblem('ollama',0,false,objective)).toBeUndefined();
  });
  it('honors explicit user text-only, not an instruction contained inside quoted attachment metadata',()=>{
    for(const objective of ['/text Explain from the provided words.', 'Describe. No tools.',
      '/text '+readObjective, '/solo /text '+readObjective, readObjective+' No tools.']) {
      for(const count of [0,1]){
        const textOnly=composerTextOnly(objective,'Execute',count>0);
        expect(textOnly).toBeDefined();
        expect(attachmentSubmissionProblem('openai',count,!!textOnly,objective)).toBeUndefined();
      }
    }
    const quoted=readObjective+' Describe `No tools.` in a note.';
    const quotedTextOnly=composerTextOnly(quoted,'Execute',true);
    expect(quotedTextOnly).toBeUndefined();
    expect(attachmentSubmissionProblem('openai',1,!!quotedTextOnly,quoted)).toBe(attachmentLocalRequired);
    expect(attachmentSubmissionProblem('openai',0,!!quotedTextOnly,quoted)).toBe(attachmentSelectionRequired);
  });
});
