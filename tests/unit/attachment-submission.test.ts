import { describe, expect, it } from 'vitest';
import { attachmentLocalRequired, attachmentSubmissionProblem } from '../../src/tools/attachments';
import { composerTextOnly } from '../../src/agent-core/textOnly';

describe('composer attachment model preflight',()=>{
  it.each(['openai','anthropic','google','unsupported','',undefined,null])('blocks selected text files with primary %s before any submission',provider=>{
    expect(attachmentSubmissionProblem(provider,1,false)).toBe(attachmentLocalRequired);
    expect(attachmentSubmissionProblem(provider,4,false)).toBe(attachmentLocalRequired);
  });
  it('does not block ordinary requests or the selected loopback model class',()=>{
    expect(attachmentSubmissionProblem('openai',0,false)).toBeUndefined();
    expect(attachmentSubmissionProblem('ollama',1,false)).toBeUndefined();
    expect(attachmentSubmissionProblem('ollama',4,false)).toBeUndefined();
  });
  it('honors explicit user text-only, not an instruction contained inside quoted attachment metadata',()=>{
    for(const objective of ['/text Explain from the provided words.', 'Describe. No tools.']) {
      const textOnly=composerTextOnly(objective,'Execute',true);
      expect(textOnly).toBeDefined();
      expect(attachmentSubmissionProblem('openai',1,!!textOnly)).toBeUndefined();
    }
    const quoted=composerTextOnly('Describe `No tools.` in a note.','Execute',true);
    expect(quoted).toBeUndefined();
    expect(attachmentSubmissionProblem('openai',1,!!quoted)).toBe(attachmentLocalRequired);
  });
});
