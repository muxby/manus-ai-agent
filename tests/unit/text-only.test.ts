import { describe, expect, it } from 'vitest';
import { answerTextOnly, composerTextOnly, decodeTextOnly } from '../../src/agent-core/textOnly';
import { selectTeam } from '../../src/agent-core/reviewTeam';
import type { Message } from '../../src/agent-core/types';
import type { ModelProvider } from '../../src/agent-core/os';

function fixture(text: string, onChat?: () => void) {
  const calls: Message[][] = [];
  const provider: ModelProvider = {
    async *chat(messages) {
      calls.push(messages);
      onChat?.();
      yield {type:'text',text};
    },
  };
  return {calls,provider};
}
const choose = (input: string, mode = 'Auto', attachments = false) =>
  decodeTextOnly(composerTextOnly(input, mode, attachments) ?? 'ordinary request');

describe('tool-free composer requests', () => {
  it('supports explicit text-only controls alongside reviewer selection', () => {
    const req = choose('/panel /text Give feedback on this sentence.');
    expect(req).toEqual({objective:'/panel Give feedback on this sentence.',omittedAttachments:false});
    expect(selectTeam(req!.objective).reviewers).toHaveLength(2);
    expect(choose('/text-only /review Write a short paragraph.')?.objective).toBe('/review Write a short paragraph.');
    expect(choose('/text Confirm this.', 'Research')?.reviewMode).toBe('Research');
  });
  it('recognizes standalone natural no-tool instructions in composer text', () => {
    expect(choose('Review this phrasing. No tools. Explain your edit.')).toBeDefined();
    expect(choose('No tools. Say hello.')).toBeDefined();
    expect(choose('Please do not use any tools.')).toBeDefined();
    expect(choose('Please answer without using tools.')).toBeDefined();
  });
  it('does not apply helper changes to instructions quoted as data or normal workspace tasks', () => {
    expect(choose('Review the displayed label "Warning. No tools."')).toBeUndefined();
    expect(choose('Proofread this: \n```\nNo tools.\n```')).toBeUndefined();
    expect(choose('Use Workspace.readText to read my notes.')).toBeUndefined();
    expect(choose('Describe a chemistry lab with no tools.')).toBeUndefined();
    expect(decodeTextOnly('Manus command brief\nAgent profile: No tools.\nUser objective:\nRead the file.')).toBeUndefined();
  });
  it('sends only the explicit objective and no metadata, instructions or tool listing', async () => {
    const req = choose('Review the attached example. No tools.', 'Review', true)!;
    const x = fixture('Final Answer: Please paste the text.');
    expect(await answerTextOnly(req, req.objective, x.provider, new AbortController().signal)).toBe('Please paste the text.');
    expect(x.calls[0]).toHaveLength(2);
    expect(x.calls[0][0].content).toContain('their contents were not provided');
    expect(x.calls[0][0].content).not.toContain('Utility.wordCount');
    expect(x.calls[0][1].content).toBe(req.objective);
  });
  it('fails closed for broken text-only payloads or when the model tries to use tools', async () => {
    expect(() => decodeTextOnly('Manus composer payload: text-only/v1\n{}')).toThrow(/invalid/i);
    const req = choose('/text Tell me a fact.')!;
    const x = fixture('Action: Utility.wordCount\nAction Input: {"text":"yellow boat"}');
    await expect(answerTextOnly(req, req.objective, x.provider, new AbortController().signal)).rejects.toThrow('No tool was run.');
    expect(x.calls).toHaveLength(1);
  });
  it('does not return a cancelled, oversized, or purported reasoning-only answer', async () => {
    const req = choose('/text Tell me a fact.')!;
    const ac = new AbortController();
    await expect(answerTextOnly(req, req.objective, fixture('partial', () => ac.abort()).provider, ac.signal)).rejects.toThrow();
    await expect(answerTextOnly(req, req.objective, fixture('x'.repeat(8193)).provider, new AbortController().signal)).rejects.toThrow(/size limit/);
    await expect(answerTextOnly(req, req.objective, fixture('Thought: no answer').provider, new AbortController().signal)).rejects.toThrow(/did not return/);
  });
});
