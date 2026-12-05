import { Injectable, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { AuthService } from '../auth/auth.service';
import { OrganizationApi } from './organization.api';

@Injectable({ providedIn: 'root' })
export class OrganizationContext {
  private readonly auth = inject(AuthService);
  private readonly api = inject(OrganizationApi);

  readonly orgId = computed(() => this.auth.user()?.orgId ?? null);

  readonly organization = rxResource({
    params: () => this.orgId() ?? undefined,
    stream: () => this.api.current(),
  });

  readonly displayName = computed(() => {
    const org = this.organization.hasValue() ? this.organization.value() : undefined;
    if (org?.name) return org.name;
    const id = this.orgId();
    return id ? `Organização ${id.slice(0, 8)}` : 'Organização';
  });
}
