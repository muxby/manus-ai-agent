


import DiffMatchPatch from 'diff-match-patch';
import { ModelProvider } from './providers';
import { Message } from './types';

export interface ConflictReport {
  winner: 'A' | 'B' | 'MERGED';
  judgmentReasoning: string;
  synthesizedConclusion: string;
}

export interface ConflictResult {
  report: ConflictReport;
  resolvedOutput: string;
}

export class ConflictResolver {
  constructor(private provider: ModelProvider) {}

  async resolveTextConflict(outputA: string, outputB: string, contextDescription: string): Promise<ConflictResult> {
    const prompt = `Given these two conflicting outputs from sub-agents A and B regarding exactly the same task context:
Context: ${contextDescription}

Output A:
${outputA}

Output B:
${outputB}

Which is more likely to be correct? Provide a reasoned judgment and a synthesized conclusion.
Format your response as JSON:
{
  "winner": "A" | "B" | "MERGED",
  "judgmentReasoning": "string",
  "synthesizedConclusion": "string"
}`;

    const messages: Message[] = [{ role: 'user', content: prompt }];

    try {
      const stream = this.provider.chat(messages);
      let responseText = '';
      for await (const chunk of stream) {
        responseText += chunk.text;
      }
      const jsonMatch = responseText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as ConflictReport;

        let resolvedOutput = parsed.synthesizedConclusion;
        if (parsed.winner === 'A') resolvedOutput = outputA;
        if (parsed.winner === 'B') resolvedOutput = outputB;

        return {
          report: parsed,
          resolvedOutput
        };
      }
    } catch (error) {
      console.error('Error resolving conflict with LLM:', error);
    }

    // Fallback if parsing fails or error occurs
    return {
      report: {
        winner: 'A',
        judgmentReasoning: 'Failed to parse LLM judgment, defaulting to A',
        synthesizedConclusion: outputA
      },
      resolvedOutput: outputA
    };
  }

  resolveCodeConflict(originalCode: string, codeA: string, codeB: string): string {
    const dmp = new DiffMatchPatch();

    const diffA = dmp.patch_make(originalCode, codeA);
    const diffB = dmp.patch_make(originalCode, codeB);

    // We try applying patches from B onto A
    // In a real advanced system, we might compute a three-way merge
    // For now, attempting a simple consecutive patch application
    const [patchedResult, results] = dmp.patch_apply(diffB, codeA);
    return patchedResult;
  }
}

