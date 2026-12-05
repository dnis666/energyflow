import type { ToolName, ToolOutput } from '../tools/types.js';
import type { AnswerEngine, EngineInput, EngineResult } from './engine.js';

/**
 * Offline engine: the intent classifier already chose the tools; this engine runs them in order
 * and renders templated pt-BR explanations. Every number in the text comes from a tool result.
 */
export class DeterministicEngine implements AnswerEngine {
  readonly provider = 'local';
  readonly model = 'deterministic-v1';

  isAvailable(): boolean {
    return true;
  }

  async run(input: EngineInput): Promise<EngineResult> {
    const outputs = new Map<ToolName, ToolOutput>();
    for (const tool of input.plannedTools) {
      const args: Record<string, unknown> = {};
      if (tool === 'search_knowledge_base') args.query = input.question.slice(0, 300);
      if (input.entities.limit && tool !== 'search_knowledge_base' && tool !== 'get_revenue_variance' && tool !== 'get_revenue_forecast') args.limit = input.entities.limit;
      if (tool === 'get_revenue_variance' && input.entities.competence) args.competence = input.entities.competence;
      try {
        outputs.set(tool, await input.executeTool(tool, args));
      } catch (e) {
        if (!input.tolerateToolFailures) throw e;
      }
    }
    return {
      rendered: input.render(outputs),
      intent: input.intent,
      confidence: input.confidence,
      provider: this.provider,
      model: this.model,
      promptTokens: 0,
      completionTokens: 0,
      outputs,
    };
  }
}
