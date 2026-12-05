import { Pipe, PipeTransform } from '@angular/core';
import {
  DecimalInput,
  formatCompetence,
  formatDate,
  formatDateTime,
  formatDecimal,
  formatEnergy,
  formatMoney,
  formatMoneyCompact,
  formatPercent,
} from '../../core/format/format';

@Pipe({ name: 'money' })
export class MoneyPipe implements PipeTransform {
  transform(value: DecimalInput, mode: 'full' | 'compact' | 'signed' = 'full'): string {
    if (mode === 'compact') return formatMoneyCompact(value);
    return formatMoney(value, { signed: mode === 'signed' });
  }
}

@Pipe({ name: 'energy' })
export class EnergyPipe implements PipeTransform {
  transform(value: DecimalInput, unit = 'MWh', decimals = 3): string {
    return formatEnergy(value, unit, decimals);
  }
}

@Pipe({ name: 'pct' })
export class PercentPipe implements PipeTransform {
  transform(value: DecimalInput, scale: 'ratio' | 'percent' = 'percent', decimals = 1, signed = false): string {
    return formatPercent(value, { scale, decimals, signed });
  }
}

@Pipe({ name: 'dec' })
export class DecimalPipeBr implements PipeTransform {
  transform(value: DecimalInput, decimals = 0): string {
    return formatDecimal(value, decimals);
  }
}

@Pipe({ name: 'competence' })
export class CompetencePipe implements PipeTransform {
  transform(value: string | null | undefined, long = false): string {
    return formatCompetence(value, long);
  }
}

@Pipe({ name: 'dateBr' })
export class DateBrPipe implements PipeTransform {
  transform(value: string | null | undefined, withTime = false): string {
    return withTime ? formatDateTime(value) : formatDate(value);
  }
}

export const FORMAT_PIPES = [MoneyPipe, EnergyPipe, PercentPipe, DecimalPipeBr, CompetencePipe, DateBrPipe] as const;
