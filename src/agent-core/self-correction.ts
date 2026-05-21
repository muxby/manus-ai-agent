/**
 * Self-Correction with Configurable Prompt Template
 * Task 11: Uses AgentConfigService for prompt template
 */

import { ModelProvider } from "./providers";
import { agentConfigService } from "./AgentConfigService";

export async function evaluateToolCall(
  provider: ModelProvider,
  toolName: string,
  toolInput: any,
  toolOutput: any,
  goal: string,
  sessionId?: string
): Promise<{ correctionNeeded: boolean; advice: string }> {
  /*
   * Self-Correction allows the agent to evaluate its own execution
   * to immediately realize if it hit a dead-end, instead of hallucinating.
   */

  // Use configurable self-correction prompt template
  const prompt = agentConfigService.buildSelfCorrectionPrompt({
    goal,
    toolName,
    toolInput,
    toolOutput,
    sessionId,
  });

  try {
    const stream = provider.chat([{ role: 'user', content: prompt }]);
    let responseText = "";
    for await (const chunk of stream) {
      responseText += chunk.text;
    }
    const match = responseText.match(/\{[\s\S]*\}/);
    if (match) {
      const parsed = JSON.parse(match[0]);
      return {
         correctionNeeded: Boolean(parsed.correctionNeeded),
         advice: parsed.advice || ""
      };
    }
  } catch (e) {
    // Evaluation failed, assume OK
  }

  return { correctionNeeded: false, advice: "" };
}
