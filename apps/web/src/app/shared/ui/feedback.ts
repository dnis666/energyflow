import { A11yModule } from '@angular/cdk/a11y';
import { ChangeDetectionStrategy, Component, Injectable, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Observable, map } from 'rxjs';
import { ApiError, toApiError } from '../../core/http/api-error';
import { Icon } from './icon';

@Injectable({ providedIn: 'root' })
export class Toast {
  private readonly snack = inject(MatSnackBar);

  success(message: string): void {
    this.snack.open(message, 'Fechar', { duration: 4000, panelClass: ['ef-toast', 'ef-toast--success'], politeness: 'polite' });
  }

  error(error: unknown, prefix?: string): void {
    const e: ApiError = toApiError(error);
    const base = `${prefix ? prefix + ': ' : ''}${e.detail ?? e.title}`;
    const msg = e.correlationId ? `${base} (Correlation ID ${e.correlationId})` : base;
    this.snack.open(msg, 'Fechar', { duration: 8000, panelClass: ['ef-toast', 'ef-toast--error'], politeness: 'assertive' });
  }

  info(message: string): void {
    this.snack.open(message, 'Fechar', { duration: 4000, panelClass: ['ef-toast'] });
  }
}

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  /** When set, a justification text is required and returned. */
  reasonLabel?: string;
}

@Component({
  selector: 'ef-confirm-dialog',
  imports: [MatDialogModule, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>{{ data.title }}</h2>
    <mat-dialog-content>
      <p class="msg">{{ data.message }}</p>
      @if (data.reasonLabel) {
        <label class="ef-field">
          <span class="ef-field__label">{{ data.reasonLabel }}</span>
          <textarea class="ef-input" rows="3" [(ngModel)]="reason" cdkFocusInitial></textarea>
        </label>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button type="button" class="ef-btn ef-btn--ghost" mat-dialog-close>{{ data.cancelLabel ?? 'Cancelar' }}</button>
      <button
        type="button"
        class="ef-btn"
        [class.ef-btn--danger]="data.tone === 'danger'"
        [class.ef-btn--primary]="data.tone !== 'danger'"
        [disabled]="!!data.reasonLabel && !reason.trim()"
        (click)="confirm()"
      >
        {{ data.confirmLabel ?? 'Confirmar' }}
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .msg { margin: 0 0 var(--ef-space-3); color: var(--ef-color-text-secondary); }
  `,
})
export class ConfirmDialog {
  protected readonly data = inject<ConfirmOptions>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<ConfirmDialog, string | true>);
  protected reason = '';

  confirm(): void {
    this.ref.close(this.data.reasonLabel ? this.reason.trim() : true);
  }
}

@Injectable({ providedIn: 'root' })
export class Confirm {
  private readonly dialog = inject(MatDialog);

  /** Emits `true` (or the typed reason) when confirmed, `null` when cancelled. */
  ask(opts: ConfirmOptions): Observable<string | true | null> {
    return this.dialog
      .open<ConfirmDialog, ConfirmOptions, string | true>(ConfirmDialog, { data: opts, width: '440px', autoFocus: 'first-tabbable' })
      .afterClosed()
      .pipe(map((r) => r ?? null));
  }
}

@Component({
  selector: 'ef-drawer',
  imports: [A11yModule, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (open()) {
      <div class="backdrop" (click)="close()" aria-hidden="true"></div>
      <aside
        class="panel"
        role="dialog"
        aria-modal="true"
        [attr.aria-label]="title()"
        cdkTrapFocus
        [cdkTrapFocusAutoCapture]="true"
        (keydown.escape)="close()"
        [style.width]="width()"
      >
        <header>
          <div class="titles">
            @if (eyebrow()) {
              <p class="eyebrow">{{ eyebrow() }}</p>
            }
            <h2>{{ title() }}</h2>
          </div>
          <button type="button" class="ef-icon-btn" (click)="close()" aria-label="Fechar painel"><ef-icon name="close" [size]="18" /></button>
        </header>
        <div class="content"><ng-content /></div>
        <footer><ng-content select="[drawer-actions]" /></footer>
      </aside>
    }
  `,
  styles: `
    .backdrop { position: fixed; inset: 0; background: var(--ef-color-overlay); z-index: 900; }
    .panel { position: fixed; top: 0; right: 0; bottom: 0; max-width: 100vw; background: var(--ef-color-surface); border-left: 1px solid var(--ef-color-border); box-shadow: var(--ef-elevation-overlay); z-index: 901; display: flex; flex-direction: column; }
    header { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--ef-space-3); padding: var(--ef-space-4) var(--ef-space-5); border-bottom: 1px solid var(--ef-color-border); }
    .eyebrow { margin: 0 0 2px; font-size: var(--ef-text-sm); color: var(--ef-color-text-muted); }
    h2 { margin: 0; font-size: var(--ef-text-lg); font-weight: var(--ef-weight-semibold); color: var(--ef-color-text-primary); }
    .content { flex: 1; overflow: auto; padding: var(--ef-space-4) var(--ef-space-5); }
    footer { display: flex; gap: var(--ef-space-2); justify-content: flex-end; padding: var(--ef-space-3) var(--ef-space-5); border-top: 1px solid var(--ef-color-border); }
    footer:empty { display: none; }
  `,
})
export class Drawer {
  readonly open = model(false);
  readonly title = input('');
  readonly eyebrow = input<string | null>(null);
  readonly width = input('520px');
  readonly closed = output<void>();

  close(): void {
    this.open.set(false);
    this.closed.emit();
  }
}
