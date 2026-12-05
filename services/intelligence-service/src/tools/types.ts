import type { CallerContext, Role } from '../auth/principal.js';
import type { Source } from '../assistant/answer.js';
import type { Entities } from '../assistant/entities.js';

export const TOOL_NAMES = [
  'get_financial_risk',
  'get_invoices_needing_attention',
  'get_revenue_variance',
  'get_contract_profitability',
  'get_volume_overrun_risk',
  'get_consumption_anomalies',
  'get_pipeline_priorities',
  'get_churn_risk',
  'get_revenue_forecast',
  'search_knowledge_base',
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export interface ToolContext {
  caller: CallerContext;
  entities: Entities;
  referenceDate: string;
}

export interface ToolOutput<T = unknown> {
  tool: ToolName;
  result: T;
  sources: Source[];
  warnings: string[];
}

export interface ToolDefinition<A = Record<string, unknown>, T = unknown> {
  name: ToolName;
  description: string;
  parameters: Record<string, unknown>;
  allowedRoles: readonly Role[];
  /** Human-readable domain for refusals ("dados financeiros"). */
  domain: string;
  run(ctx: ToolContext, args: A): Promise<ToolOutput<T>>;
}
