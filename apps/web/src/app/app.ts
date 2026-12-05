import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { AuthService } from './core/auth/auth.service';
import { ThemeService } from './core/theme/theme.service';

@Component({
  selector: 'ef-root',
  imports: [RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (auth.bootError(); as err) {
      <main class="boot-error" role="alert">
        <h1>EnergyFlow indisponível</h1>
        <p>{{ err }}</p>
        <button type="button" class="ef-btn ef-btn--primary" (click)="reload()">Tentar novamente</button>
      </main>
    } @else if (auth.user()) {
      <router-outlet />
    }
  `,
  styles: `
    .boot-error { max-width: 560px; margin: 15vh auto; padding: var(--ef-space-6); background: var(--ef-color-surface); border: 1px solid var(--ef-color-border); border-radius: var(--ef-radius-md); }
    h1 { margin: 0 0 var(--ef-space-2); font-size: var(--ef-text-xl); }
    p { color: var(--ef-color-text-secondary); margin: 0 0 var(--ef-space-4); }
  `,
})
export class App {
  protected readonly auth = inject(AuthService);
  constructor() {
    inject(ThemeService);
  }
  reload(): void {
    window.location.reload();
  }
}
