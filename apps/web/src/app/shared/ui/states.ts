import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  Directive,
  Resource,
  TemplateRef,
  computed,
  contentChild,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { Clipboard } from '@angular/cdk/clipboard';
import { ApiError, toApiError } from '../../core/http/api-error';
import { Icon } from './icon';

export type SkeletonKind = 'table' | 'kpis' | 'chart' | 'detail' | 'list' | 'block';

@Component({
  selector: 'ef-skeleton',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="sr-only" role="status">Carregando…</div>
    @switch (kind()) {
      @case ('kpis') {
        <div class="kpis">
          @for (i of rowsArr(); track i) {
            <div class="kpi"><span class="bar w40"></span><span class="bar big w70"></span><span class="bar w50"></span></div>
          }
        </div>
      }
      @case ('chart') {
        <div class="chart" [style.height.px]="height()">
          @for (h of chartBars; track $index) {
            <span class="col" [style.height.%]="h"></span>
          }
        </div>
      }
      @case ('table') {
        <div class="table">
          <div class="row head"><span class="bar w20"></span><span class="bar w30"></span><span class="bar w15"></span><span class="bar w20"></span></div>
          @for (i of rowsArr(); track i) {
            <div class="row"><span class="bar w30"></span><span class="bar w20"></span><span class="bar w15"></span><span class="bar w20"></span></div>
          }
        </div>
      }
      @default {
        <div class="list">
          @for (i of rowsArr(); track i) {
            <span class="bar" [class.w70]="i % 2 === 0" [class.w50]="i % 2 === 1"></span>
          }
        </div>
      }
    }
  `,
  styles: `
    :host { display: block; }
    .bar { display: block; height: 10px; border-radius: 2px; background: var(--ef-color-skeleton); animation: pulse 1.4s ease-in-out infinite; }
    .bar.big { height: 22px; }
    .w15 { width: 15%; } .w20 { width: 20%; } .w30 { width: 30%; } .w40 { width: 40%; } .w50 { width: 50%; } .w70 { width: 70%; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: var(--ef-space-3); }
    .kpi { display: grid; gap: 10px; padding: var(--ef-space-4); border: 1px solid var(--ef-color-border); border-radius: var(--ef-radius-md); background: var(--ef-color-surface); }
    .chart { display: flex; align-items: flex-end; gap: 6px; padding: var(--ef-space-4) 0; }
    .col { flex: 1; background: var(--ef-color-skeleton); border-radius: 2px 2px 0 0; animation: pulse 1.4s ease-in-out infinite; }
    .table .row { display: grid; grid-template-columns: 2fr 1.4fr 1fr 1.2fr; gap: var(--ef-space-4); align-items: center; height: 36px; padding: 0 var(--ef-space-3); border-bottom: 1px solid var(--ef-color-border); }
    .table .row.head { background: var(--ef-color-surface-subtle); }
    .list { display: grid; gap: 12px; padding: var(--ef-space-3) 0; }
    @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.55; } }
    @media (prefers-reduced-motion: reduce) { .bar, .col { animation: none; } }
  `,
})
export class Skeleton {
  readonly kind = input<SkeletonKind>('block');
  readonly rows = input(6);
  readonly height = input(240);
  protected readonly rowsArr = computed(() => Array.from({ length: this.rows() }, (_, i) => i));
  protected readonly chartBars = [42, 58, 50, 66, 61, 72, 69, 78, 74, 83, 80, 88];
}

@Component({
  selector: 'ef-empty-state',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ef-icon [name]="icon()" [size]="20" />
    <div>
      <p class="title">{{ title() }}</p>
      @if (message()) {
        <p class="msg">{{ message() }}</p>
      }
      <ng-content />
    </div>
  `,
  styles: `
    :host { display: flex; gap: var(--ef-space-3); align-items: flex-start; padding: var(--ef-space-6) var(--ef-space-4); color: var(--ef-color-text-muted); }
    .title { margin: 0; font-weight: var(--ef-weight-medium); color: var(--ef-color-text-secondary); }
    .msg { margin: 4px 0 0; font-size: var(--ef-text-md); }
  `,
})
export class EmptyState {
  readonly title = input('Nenhum registro encontrado');
  readonly message = input<string | null>(null);
  readonly icon = input('empty');
}

@Component({
  selector: 'ef-error-state',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.role]': "compact() ? null : 'alert'", '[attr.data-kind]': 'err().kind', '[class.compact]': 'compact()' },
  template: `
    @if (compact()) {
      <ef-icon [name]="err().kind === 'unavailable' ? 'unplug' : 'error'" [size]="16" class="ico" />
      <span class="compact-msg">{{ err().title }} — dados desta seção dependem da mesma consulta.</span>
    } @else {
      <ef-icon [name]="err().kind === 'unavailable' ? 'unplug' : 'error'" [size]="18" class="ico" />
      <div class="body">
        <p class="title">{{ err().title }}</p>
        @if (err().detail) {
          <p class="msg">{{ err().detail }}</p>
        }
        <p class="meta">
          @if (err().status) {
            <span>HTTP {{ err().status }}</span>
          }
          @if (err().correlationId) {
            <span>
              Correlation ID <code>{{ err().correlationId }}</code>
              <button type="button" class="link" (click)="copy()">{{ copied() ? 'copiado' : 'copiar' }}</button>
            </span>
          }
        </p>
        @if (retryable()) {
          <button type="button" class="ef-btn ef-btn--secondary ef-btn--sm retry" (click)="retry.emit()">Tentar novamente</button>
        }
      </div>
    }
  `,
  styles: `
    :host { display: flex; gap: var(--ef-space-3); align-items: flex-start; padding: var(--ef-space-3) var(--ef-space-4); border: 1px solid var(--ef-color-border); border-left: 3px solid var(--ef-color-negative); background: var(--ef-color-surface-subtle); border-radius: var(--ef-radius-md); }
    :host([data-kind='unavailable']) { border-left-color: var(--ef-color-border-strong); }
    :host(.compact) { align-items: center; padding: var(--ef-space-2) var(--ef-space-3); }
    .compact-msg { font-size: var(--ef-text-md); color: var(--ef-color-text-muted); }
    :host([data-kind='unavailable']) .ico { color: var(--ef-color-text-muted); }
    .ico { color: var(--ef-color-negative); margin-top: 1px; }
    .body { flex: 1; min-width: 0; }
    .title { margin: 0; font-weight: var(--ef-weight-semibold); color: var(--ef-color-text-primary); }
    .msg { margin: 4px 0 0; color: var(--ef-color-text-secondary); font-size: var(--ef-text-md); overflow-wrap: anywhere; }
    .meta { display: flex; flex-wrap: wrap; gap: var(--ef-space-4); margin: 8px 0 0; font-size: var(--ef-text-sm); color: var(--ef-color-text-muted); }
    .retry { margin-top: var(--ef-space-3); }
    code { font-family: var(--ef-font-mono); font-size: var(--ef-text-sm); color: var(--ef-color-text-secondary); }
    .link { border: 0; background: none; padding: 0 0 0 6px; color: var(--ef-color-info); cursor: pointer; font: inherit; text-decoration: underline; }
  `,
})
export class ErrorState {
  readonly error = input.required<unknown>();
  readonly retryable = input(true);
  /** One-line variant for secondary panels that share a failed query already reported on the page. */
  readonly compact = input(false);
  readonly retry = output<void>();
  protected readonly err = computed<ApiError>(() => toApiError(this.error()));
  protected readonly copied = signal(false);
  private readonly clipboard = inject(Clipboard);

  copy(): void {
    const id = this.err().correlationId;
    if (id && this.clipboard.copy(id)) {
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 1500);
    }
  }
}

@Directive({ selector: 'ng-template[efReady]' })
export class ReadyTemplate<T> {
  readonly efReady = input<Resource<T | undefined> | undefined>(undefined);
  readonly tpl = inject<TemplateRef<{ $implicit: T }>>(TemplateRef);
  static ngTemplateContextGuard<T>(_dir: ReadyTemplate<T>, _ctx: unknown): _ctx is { $implicit: T } {
    return true;
  }
}

/**
 * Renders the loading / error / empty / ready state of an Angular resource.
 * Usage: <ef-async [ref]="res" skeleton="table"><ng-template [efReady]="res" let-v>…</ng-template></ef-async>
 */
@Component({
  selector: 'ef-async',
  imports: [NgTemplateOutlet, Skeleton, ErrorState, EmptyState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (state()) {
      @case ('loading') {
        <ef-skeleton [kind]="skeleton()" [rows]="rows()" [height]="height()" />
      }
      @case ('error') {
        <ef-error-state [error]="ref().error()" (retry)="ref().reload()" />
      }
      @case ('empty') {
        <ef-empty-state [title]="emptyTitle()" [message]="emptyMessage()" />
      }
      @case ('ready') {
        @if (ref().isLoading()) {
          <div class="reloading" role="progressbar" aria-label="Atualizando"></div>
        }
        <ng-container *ngTemplateOutlet="tpl()!.tpl; context: { $implicit: ref().value() }" />
      }
    }
  `,
  styles: `
    :host { display: block; position: relative; }
    .reloading { position: absolute; inset: 0 0 auto 0; height: 2px; background: linear-gradient(90deg, transparent, var(--ef-color-accent), transparent); background-size: 50% 100%; background-repeat: no-repeat; animation: slide 1s linear infinite; z-index: 1; }
    @keyframes slide { from { background-position: -50% 0; } to { background-position: 150% 0; } }
    @media (prefers-reduced-motion: reduce) { .reloading { animation: none; background: var(--ef-color-accent); opacity: 0.5; } }
  `,
})
export class AsyncState<T> {
  readonly ref = input.required<Resource<T | undefined> & { reload(): boolean }>();
  readonly isEmpty = input<(v: T) => boolean>(defaultIsEmpty);
  readonly skeleton = input<SkeletonKind>('block');
  readonly rows = input(6);
  readonly height = input(240);
  readonly emptyTitle = input('Nenhum registro encontrado');
  readonly emptyMessage = input<string | null>(null);
  protected readonly tpl = contentChild(ReadyTemplate);

  protected readonly state = computed<'loading' | 'error' | 'empty' | 'ready'>(() => {
    const r = this.ref();
    if (r.error()) return 'error';
    if (!r.hasValue()) return 'loading';
    const v = r.value();
    if (v === undefined || v === null) return 'loading';
    return this.isEmpty()(v as T) ? 'empty' : 'ready';
  });
}

export function defaultIsEmpty(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'object' && 'items' in (v as object)) return ((v as { items: unknown[] }).items ?? []).length === 0;
  return false;
}
