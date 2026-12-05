import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../core/auth/auth.service';
import { ROLE_LABELS } from '../core/auth/roles';
import { Icon } from '../shared/ui/icon';

@Component({
  selector: 'ef-access-denied',
  imports: [RouterLink, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="ef-panel box">
      <ef-icon name="lock" [size]="22" />
      <div>
        <h1>Acesso não permitido</h1>
        <p>
          Seu perfil ({{ roles() }}) não inclui acesso a esta área. A autorização é validada pelo backend; se precisar de acesso,
          solicite ao administrador da organização.
        </p>
        <a routerLink="/" class="ef-btn ef-btn--secondary">Voltar ao início</a>
      </div>
    </section>
  `,
  styleUrl: './status-pages.scss',
})
export class AccessDenied {
  readonly pagina = input<string>();
  private readonly auth = inject(AuthService);
  protected roles(): string {
    return this.auth.roles().map((r) => ROLE_LABELS[r]).join(', ') || 'sem papéis';
  }
}

@Component({
  selector: 'ef-not-found',
  imports: [RouterLink, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="ef-panel box">
      <ef-icon name="search" [size]="22" />
      <div>
        <h1>Página não encontrada</h1>
        <p>O endereço acessado não corresponde a nenhuma página do EnergyFlow.</p>
        <a routerLink="/" class="ef-btn ef-btn--secondary">Voltar ao início</a>
      </div>
    </section>
  `,
  styleUrl: './status-pages.scss',
})
export class NotFound {}
