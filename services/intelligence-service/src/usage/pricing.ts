import { Decimal } from '../common/decimal.js';
import type { AppConfig } from '../config/app-config.js';

export function estimateCostUsd(table: AppConfig['priceTable'], provider: string, model: string, promptTokens: number, completionTokens: number): string {
  if (provider === 'local') return '0.000000';
  const price = table[model] ?? table.default;
  return new Decimal(promptTokens)
    .div(1_000_000)
    .times(price.input)
    .plus(new Decimal(completionTokens).div(1_000_000).times(price.output))
    .toFixed(6, Decimal.ROUND_HALF_EVEN);
}

/** Rough pre-flight estimate (≈4 chars/token) used to refuse requests that would cross the budget. */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4) + 1500;
