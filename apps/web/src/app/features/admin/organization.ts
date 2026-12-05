import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatSelectModule } from '@angular/material/select';
import { AuthService } from '../../core/auth/auth.service';
import { Organization, OrganizationApi, OrganizationUpdate } from '../../core/api/organization.api';
import { Toast } from '../../shared/ui/feedback';
import { SHARED } from '../../shared/shared';

const BR_TIMEZONES = [
  'America/Sao_Paulo',
  'America/Bahia',
  'America/Fortaleza',
  'America/Recife',
  'America/Belem',
  'America/Manaus',
  'America/Cuiaba',
  'America/Campo_Grande',
  'America/Porto_Velho',
  'America/Boa_Vista',
  'America/Rio_Branco',
  'America/Noronha',
];

@Component({
  selector: 'ef-organization',
  imports: [...SHARED, ReactiveFormsModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ef-page-header title="Organização" eyebrow="Administração" subtitle="Dados do tenant atual, resolvido a partir do token de acesso" />

    <ef-async [ref]="org" skeleton="detail" [isEmpty]="never">
      <ng-template [efReady]="org" let-o>
        <div class="ef-grid-main-side">
          <section class="ef-panel">
            <header class="ef-panel__header">
              <div>
                <h2 class="ef-panel__title">Configurações</h2>
                <p class="ef-panel__subtitle">
                  @if (canEdit()) {
                    Alterações são aplicadas a todos os serviços da organização.
                  } @else {
                    Somente administradores podem alterar estas configurações.
                  }
                </p>
              </div>
            </header>
            <form class="ef-panel__body ef-stack" [formGroup]="form" (ngSubmit)="save()">
              <div class="ef-form-grid">
                <label class="ef-field full">
                  <span class="ef-field__label">Nome da organização</span>
                  <input class="ef-input" formControlName="name" [readonly]="!canEdit()" />
                  @if (form.controls.name.touched && form.controls.name.invalid) {
                    <span class="ef-field__error">Informe entre 2 e 200 caracteres.</span>
                  }
                </label>
                <div class="ef-field">
                  <span class="ef-field__label" id="tz-label">Fuso horário</span>
                  <mat-select class="ef-compact-select" formControlName="timezone" aria-labelledby="tz-label">
                    @for (tz of timezones(); track tz) {
                      <mat-option [value]="tz">{{ tz.replace('_', ' ') }}</mat-option>
                    }
                  </mat-select>
                  <span class="ef-field__hint">Usado em fechamentos, vencimentos e relatórios.</span>
                </div>
                <label class="ef-field">
                  <span class="ef-field__label">Retenção de dados pessoais (dias)</span>
                  <input class="ef-input num" type="number" min="30" max="3650" formControlName="dataRetentionDays" [readonly]="!canEdit()" />
                  @if (form.controls.dataRetentionDays.touched && form.controls.dataRetentionDays.invalid) {
                    <span class="ef-field__error">Entre 30 e 3650 dias.</span>
                  } @else {
                    <span class="ef-field__hint">Política LGPD: prazo de guarda de dados pessoais de leads e contatos.</span>
                  }
                </label>
              </div>
              @if (canEdit()) {
                <div class="actions">
                  <button type="button" class="ef-btn ef-btn--ghost" [disabled]="saving() || form.pristine" (click)="reset(o)">Descartar</button>
                  <button type="submit" class="ef-btn ef-btn--primary" [disabled]="saving() || form.pristine">Salvar alterações</button>
                </div>
              }
            </form>
          </section>

          <section class="ef-panel">
            <header class="ef-panel__header"><h2 class="ef-panel__title">Identificação</h2></header>
            <div class="ef-panel__body">
              <dl class="ef-dl">
                <dt>CNPJ</dt><dd class="mono">{{ o.cnpj ?? '—' }}</dd>
                <dt>Slug</dt><dd class="mono">{{ o.slug ?? '—' }}</dd>
                <dt>ID do tenant</dt><dd class="mono small">{{ o.id }}</dd>
                <dt>Criada em</dt><dd>{{ o.createdAt ?? null | dateBr }}</dd>
                <dt>Atualizada em</dt><dd>{{ o.updatedAt ?? null | dateBr: true }}</dd>
              </dl>
            </div>
          </section>
        </div>
      </ng-template>
    </ef-async>
  `,
  styles: `
    .actions { display: flex; justify-content: flex-end; gap: var(--ef-space-2); }
    .small { font-size: var(--ef-text-sm); }
  `,
})
export class OrganizationPage {
  private readonly api = inject(OrganizationApi);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(Toast);
  private readonly fb = inject(FormBuilder);

  protected readonly org = rxResource({ stream: () => this.api.current() });
  protected readonly canEdit = computed(() => this.auth.can('adminWrite'));
  protected readonly saving = signal(false);
  protected readonly never = () => false;

  protected readonly form = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(200)]],
    timezone: ['America/Sao_Paulo', Validators.required],
    dataRetentionDays: [1825, [Validators.required, Validators.min(30), Validators.max(3650)]],
  });

  protected readonly timezones = computed(() => {
    const current = this.org.hasValue() ? this.org.value()?.timezone : undefined;
    return current && !BR_TIMEZONES.includes(current) ? [current, ...BR_TIMEZONES] : BR_TIMEZONES;
  });

  constructor() {
    effect(() => {
      if (this.org.hasValue()) {
        const o = this.org.value();
        if (o) this.reset(o);
      }
    });
    effect(() => {
      if (this.canEdit()) this.form.enable({ emitEvent: false });
      else this.form.disable({ emitEvent: false });
    });
  }

  reset(o: Organization): void {
    this.form.reset({ name: o.name, timezone: o.timezone ?? 'America/Sao_Paulo', dataRetentionDays: o.dataRetentionDays ?? 1825 });
  }

  save(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    const body: OrganizationUpdate = { name: v.name.trim(), timezone: v.timezone, dataRetentionDays: Number(v.dataRetentionDays) };
    this.saving.set(true);
    this.api.update(body).subscribe({
      next: (o) => {
        this.saving.set(false);
        this.org.set(o);
        this.toast.success('Configurações da organização salvas.');
      },
      error: (e) => {
        this.saving.set(false);
        this.toast.error(e, 'Não foi possível salvar');
      },
    });
  }
}
