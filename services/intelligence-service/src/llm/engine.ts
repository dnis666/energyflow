import type { Intent } from '../assistant/answer.js';
import type { Entities } from '../assistant/entities.js';
import type { Rendered } from '../assistant/renderers.js';
import type { ToolDefinition, ToolName, ToolOutput } from '../tools/types.js';

export interface EngineInput {
  /** Question already redacted for the target provider. */
  question: string;
  intent: Intent;
  confidence: number;
  entities: Entities;
  /** Tools the deterministic plan selected for the intent (already filtered by role). */
  plannedTools: ToolName[];
  /** Allow-list of tools the caller's role can use; the only tools exposed to an LLM. */
  allowedTools: ToolDefinition<any, any>[];
  executeTool: (name: string, args: Record<string, unknown>) => Promise<ToolOutput>;
  /** Executive summary: a failing section must not fail the whole answer. */
  tolerateToolFailures?: boolean;
  history?: { role: 'user' | 'assistant'; content: string }[];
  render: (outputs: Map<ToolName, ToolOutput>) => Rendered;
}

export interface EngineResult {
  rendered: Rendered;
  intent: Intent;
  confidence: number;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  outputs: Map<ToolName, ToolOutput>;
}

/** Port implemented by the deterministic engine and by external LLM adapters. */
export interface AnswerEngine {
  readonly provider: string;
  readonly model: string;
  isAvailable(): boolean;
  run(input: EngineInput): Promise<EngineResult>;
}
