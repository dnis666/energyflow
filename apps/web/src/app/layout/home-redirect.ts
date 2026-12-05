import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../core/auth/auth.service';
import { NAVIGATION } from '../core/nav/navigation';

@Component({
  selector: 'ef-home-redirect',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '',
})
export class HomeRedirect {
  constructor() {
    const auth = inject(AuthService);
    const first = NAVIGATION.flatMap((g) => g.items).find((i) => auth.can(i.access));
    inject(Router).navigateByUrl(first?.path ?? '/inteligencia/assistente', { replaceUrl: true });
  }
}
