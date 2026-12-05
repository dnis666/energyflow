import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Answer, AnswerSeries, AnswerTable, Severity } from '../../core/api/intelligence.api';
import { axisMoney, axisTooltip, valueMoney } from '../../core/format/chart-format';
import { formatCompetence, formatDateTime, formatDecimal, formatPercent, toChartNumber } from '../../core/format/format';
import { ThemeService } from '../../core/theme/theme.service';
import { ChartPanel } from '../../shared/ui/chart-panel';
import { Icon } from '../../shared/ui/icon';
import { StatusBadge, Tone } from '../../shared/ui/status-badge';
import {
  ACTION_TYPE_LABEL,
  INTENT_LABEL,
  OUTCOME_LABEL,
  SECTION_LABEL,
  SERVICE_LABEL,
  columnLabel,
  formatCell,
  isIdColumn,
  isNumericColumn,
  parseAnswerText,
  rowLink,
  seriesLabel,
} from './answer-format';

const SEVERITY: Record<Severity, { label: string; tone: Tone }> = {
  CRITICAL: { label: 'Crítico', tone: 'negative' },
  HIGH: { label: 'Alto', tone: 'negative' },
  MEDIUM: { label: 'Médio', tone: 'warning' },
  LOW: { label: 'Baixo', tone: 'info' },
  INFO: { label: 'Info', tone: 'neutral' },
};

/** Table returned by the assistant: pt-BR headers, formatting by column suffix, *Id columns become row links. */
@Component({
  selector: 'ef-answer-table',
  imports: [RouterLink, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap">
      <table class="ef-answer-table">
        @if (caption()) {
          <caption>{{ caption() }}</caption>
        }
        <thead>
          <tr>
            @for (c of visible(); track c.index) {
              <th scope="col" [class.num]="c.numeric">{{ c.label }}</th>
            }
            @if (hasLinks()) {
              <th scope="col"><span class="sr-only">Abrir</span></th>
            }
          </tr>
        </thead>
        <tbody>
          @for (r of body(); track $index) {
            <tr>
              @for (c of visible(); track c.index) {
                <td [class.num]="c.numeric">{{ r.cells[c.index] }}</td>
              }
              @if (hasLinks()) {
                <td class="link">
                  @if (r.link) {
                    <a [routerLink]="r.link" [attr.aria-label]="'Abrir registro ' + ($index + 1)"><ef-icon name="external" [size]="14" /></a>
                  }
                </td>
              }
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
  styles: `
    .wrap { overflow-x: auto; border: 1px solid var(--ef-color-border); border-radius: var(--ef-radius-md); }
    table { width: 100%; border-collapse: collapse; font-size: var(--ef-text-sm); font-variant-numeric: tabular-nums; }
    caption { text-align: left; padding: var(--ef-space-2) var(--ef-space-3); font-weight: var(--ef-weight-semibold); color: var(--ef-color-text-primary); border-bottom: 1px solid var(--ef-color-border); }
    th { text-align: left; font-weight: var(--ef-weight-medium); color: var(--ef-color-text-secondary); background: var(--ef-color-surface-subtle); padding: 6px var(--ef-space-3); white-space: nowrap; border-bottom: 1px solid var(--ef-color-border); }
    td { padding: 6px var(--ef-space-3); border-bottom: 1px solid var(--ef-color-border-subtle, var(--ef-color-border)); color: var(--ef-color-text-primary); vertical-align: top; }
    tr:last-child td { border-bottom: 0; }
    td:first-child { white-space: nowrap; }
    .num { text-align: right; white-space: nowrap; }
    .link { width: 28px; text-align: center; }
    .link a { color: var(--ef-color-accent); display: inline-flex; padding: 2px; border-radius: var(--ef-radius-sm); }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
  `,
})
export class AnswerTableView {
  readonly table = input.required<AnswerTable>();
  readonly caption = input<string | null>(null);

  protected readonly visible = computed(() =>
    this.table()
      .columns.map((c, index) => ({ key: c, index, label: columnLabel(c), numeric: isNumericColumn(c) }))
      .filter((c) => !isIdColumn(c.key)),
  );

  protected readonly body = computed(() => {
    const t = this.table();
    return t.rows.map((row) => ({
      cells: row.map((v, i) => formatCell(t.columns[i], v)),
      link: rowLink(t.columns, row),
    }));
  });

  protected readonly hasLinks = computed(() => this.body().some((r) => !!r.link));
}

/** Structured rendering of an assistant Answer (text, findings, table, series, sources, actions, usage). */
@Component({
  selector: 'ef-answer-view',
  imports: [AnswerTableView, ChartPanel, Icon, StatusBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let a = answer();
    <div class="meta">
      <ef-status-badge [label]="intentLabel()" tone="accent" />
      <ef-status-badge [label]="outcome().label" [tone]="outcome().tone" />
      <span class="muted">Confiança {{ confidence() }}</span>
      @if (a.degraded) {
        <ef-status-badge label="Modo degradado" tone="warning" />
      }
    </div>

    <div class="text">
      @for (line of text(); track $index) {
        <p [class.item]="line.item" [class.gap]="line.blank">
          @for (p of line.parts; track $index) {
            @if (p.bold) {
              <strong>{{ p.text }}</strong>
            } @else {
              {{ p.text }}
            }
          }
        </p>
      }
    </div>

    @if (a.findings.length) {
      <section class="block" aria-label="Achados">
        <h3>Achados</h3>
        <ul class="findings">
          @for (f of a.findings; track $index) {
            <li>
              <ef-status-badge [label]="sev(f.severity).label" [tone]="sev(f.severity).tone" />
              <div>
                <p class="f-title">{{ f.title }}</p>
                @if (f.detail) {
                  <p class="f-detail">{{ f.detail }}</p>
                }
              </div>
            </li>
          }
        </ul>
      </section>
    }

    @if (chart(); as opts) {
      <ef-chart-panel class="block chart" title="Série retornada" subtitle="Valores em R$ por competência" [options]="opts" [height]="240" />
    }

    @if (a.data.table; as t) {
      <section class="block" aria-label="Dados">
        <ef-answer-table [table]="t" />
      </section>
    }

    @if (sections().length) {
      <details class="block sections" [open]="expandSections()">
        <summary>Dados por tema ({{ sections().length }} tabelas)</summary>
        @for (s of sections(); track s.key) {
          <section class="block" [attr.aria-label]="s.label">
            <ef-answer-table [table]="s.table" [caption]="s.label" />
          </section>
        }
      </details>
    }

    @if (a.data.citations?.length) {
      <section class="block" aria-label="Base de conhecimento">
        <h3>Trechos da base de conhecimento</h3>
        <ul class="citations">
          @for (c of a.data.citations; track $index) {
            <li><ef-icon name="file" [size]="14" /> <span class="mono">{{ c.file }}</span> — {{ c.heading }}</li>
          }
        </ul>
      </section>
    }

    @if (a.suggestedActions.length) {
      <section class="block" aria-label="Ações sugeridas">
        <h3>Ações sugeridas</h3>
        <ul class="actions">
          @for (s of a.suggestedActions; track $index) {
            <li>
              <div class="a-head">
                <strong>{{ actionLabel(s.type) }}</strong>
                <ef-status-badge label="Requer aprovação" tone="warning" />
              </div>
              <p>{{ s.description }}</p>
            </li>
          }
        </ul>
        <p class="note">Nenhuma ação é executada automaticamente. A aprovação é registrada em Relatórios por outro usuário com perfil aprovador.</p>
      </section>
    }

    @if (a.sources.length) {
      <section class="block" aria-label="Fontes">
        <h3>Fontes</h3>
        <ul class="sources">
          @for (s of a.sources; track $index) {
            <li class="chip" [title]="s.endpoint">
              <ef-icon name="database" [size]="12" />
              <span class="svc">{{ serviceLabel(s.service) }}</span>
              <span class="ep mono">{{ s.endpoint }}</span>
              <span class="muted">{{ when(s.retrievedAt) }}</span>
              @if (s.recordIds.length) {
                <span class="muted">· {{ s.recordIds.length }} registro(s)</span>
              }
            </li>
          }
        </ul>
      </section>
    }

    @if (showUsage()) {
      <p class="usage muted">
        Modelo {{ a.usage.provider }}/{{ a.usage.model }} · {{ int(a.usage.promptTokens) }} + {{ int(a.usage.completionTokens) }} tokens · US$ {{ usd(a.usage.costUsd) }}
      </p>
    }
  `,
  styles: `
    :host { display: block; }
    .meta { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ef-space-2); margin-bottom: var(--ef-space-3); }
    .muted { color: var(--ef-color-text-muted); font-size: var(--ef-text-sm); }
    .text p { margin: 0 0 var(--ef-space-1); line-height: 1.55; color: var(--ef-color-text-primary); white-space: pre-wrap; }
    .text p.gap { height: var(--ef-space-2); margin: 0; }
    .text p.item { padding-left: var(--ef-space-3); }
    .block { margin-top: var(--ef-space-4); }
    h3 { margin: 0 0 var(--ef-space-2); font-size: var(--ef-text-sm); font-weight: var(--ef-weight-semibold); color: var(--ef-color-text-secondary); text-transform: none; }
    ul { list-style: none; margin: 0; padding: 0; }
    .findings li { display: flex; gap: var(--ef-space-3); align-items: flex-start; padding: var(--ef-space-2) 0; border-top: 1px solid var(--ef-color-border); }
    .findings li:first-child { border-top: 0; }
    .findings ef-status-badge { flex: none; min-width: 64px; justify-content: center; }
    .f-title { margin: 0; font-weight: var(--ef-weight-medium); color: var(--ef-color-text-primary); }
    .f-detail { margin: 2px 0 0; color: var(--ef-color-text-secondary); font-size: var(--ef-text-sm); }
    .chart { border: 1px solid var(--ef-color-border); box-shadow: none; }
    .citations li { display: flex; align-items: center; gap: 6px; font-size: var(--ef-text-sm); color: var(--ef-color-text-secondary); padding: 2px 0; }
    .mono { font-family: var(--ef-font-mono); font-size: 12px; }
    .actions li { border: 1px solid var(--ef-color-border); border-radius: var(--ef-radius-md); padding: var(--ef-space-2) var(--ef-space-3); margin-bottom: var(--ef-space-2); }
    .actions p { margin: 4px 0 0; font-size: var(--ef-text-sm); color: var(--ef-color-text-secondary); }
    .a-head { display: flex; align-items: center; justify-content: space-between; gap: var(--ef-space-2); }
    .note { margin: 0; font-size: var(--ef-text-sm); color: var(--ef-color-text-muted); }
    .sources { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; padding: 3px 8px; border: 1px solid var(--ef-color-border); border-radius: var(--ef-radius-sm); background: var(--ef-color-surface-subtle); font-size: 12px; color: var(--ef-color-text-secondary); }
    .svc { font-weight: var(--ef-weight-semibold); color: var(--ef-color-text-primary); }
    .ep { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 340px; }
    .sections summary { cursor: pointer; font-size: var(--ef-text-sm); font-weight: var(--ef-weight-semibold); color: var(--ef-color-text-secondary); padding: var(--ef-space-1) 0; }
    .usage { margin: var(--ef-space-3) 0 0; }
  `,
})
export class AnswerView {
  readonly answer = input.required<Answer>();
  readonly showUsage = input(true);
  readonly expandSections = input(false);

  private readonly theme = inject(ThemeService);

  protected readonly text = computed(() => parseAnswerText(this.answer().answer ?? ''));
  protected readonly intentLabel = computed(() => INTENT_LABEL[this.answer().intent] ?? this.answer().intent);
  protected readonly outcome = computed(() => OUTCOME_LABEL[this.answer().outcome] ?? { label: this.answer().outcome, tone: 'neutral' as const });
  protected readonly confidence = computed(() => formatPercent(String(this.answer().confidence ?? 0), { scale: 'ratio', decimals: 0 }));

  protected readonly sections = computed(() => {
    const s = this.answer().data?.sections;
    if (!s) return [];
    return Object.entries(s)
      .filter((e): e is [string, AnswerTable] => !!e[1] && !Array.isArray(e[1]) && Array.isArray((e[1] as AnswerTable).rows) && (e[1] as AnswerTable).rows.length > 0)
      .map(([key, table]) => ({ key, label: SECTION_LABEL[key] ?? key, table }));
  });

  protected readonly chart = computed(() => {
    const series: AnswerSeries[] = [...(this.answer().data?.series ?? [])];
    const s = this.answer().data?.sections;
    if (s) for (const v of Object.values(s)) if (Array.isArray(v)) series.push(...v);
    if (!series.length) return null;
    const xs = [...new Set(series.flatMap((x) => x.points.map((p) => p.x)))].sort();
    const p = this.theme.chart();
    const projected = (name: string) => /forecast|scheduled/i.test(name);
    return {
      tooltip: { formatter: axisTooltip({}, valueMoney) },
      legend: { data: series.map((x) => seriesLabel(x.name)) },
      xAxis: { data: xs.map((x) => formatCompetence(x)) },
      yAxis: { type: 'value', axisLabel: { formatter: axisMoney } },
      series: series.map((x, i) => {
        const byX = new Map(x.points.map((pt) => [pt.x, toChartNumber(pt.y as string)]));
        const color = p.categorical[i % p.categorical.length];
        return {
          name: seriesLabel(x.name),
          type: 'line',
          symbolSize: 5,
          connectNulls: false,
          lineStyle: { width: 2, type: projected(x.name) ? 'dashed' : 'solid', color },
          itemStyle: { color },
          data: xs.map((k) => byX.get(k) ?? null),
        };
      }),
    };
  });

  protected sev(s: Severity) {
    return SEVERITY[s] ?? SEVERITY.INFO;
  }
  protected actionLabel(t: string): string {
    return ACTION_TYPE_LABEL[t] ?? t;
  }
  protected serviceLabel(s: string): string {
    return SERVICE_LABEL[s] ?? s;
  }
  protected when(v: string): string {
    return formatDateTime(v);
  }
  protected int(v: number): string {
    return formatDecimal(v ?? 0, 0);
  }
  protected usd(v: string): string {
    return formatDecimal(v ?? '0', 4);
  }
}
