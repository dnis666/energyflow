import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';
import { AccessKey } from './roles';

export const accessGuard: CanActivateFn = (route) => {
  const auth = inject(AuthService);
  const key = route.data['access'] as AccessKey | undefined;
  if (!auth.user()) return false;
  if (!key || auth.can(key)) return true;
  return inject(Router).createUrlTree(['/acesso-negado'], { queryParams: { pagina: route.routeConfig?.path ?? '' } });
};
