import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiClient } from './api-client';

/** Current tenant, resolved by commercial-service from the token's org_id: GET/PATCH /api/v1/commercial/admin/organization. */
export interface Organization {
  id: string;
  name: string;
  slug?: string;
  cnpj?: string | null;
  /** IANA timezone, e.g. America/Sao_Paulo. */
  timezone?: string;
  /** LGPD retention for personal data, 30–3650 days. */
  dataRetentionDays?: number;
  createdAt?: string;
  updatedAt?: string;
  [key: string]: unknown;
}

export interface OrganizationUpdate {
  name?: string;
  timezone?: string;
  dataRetentionDays?: number;
}

@Injectable({ providedIn: 'root' })
export class OrganizationApi {
  private readonly api = inject(ApiClient);

  current(): Observable<Organization> {
    return this.api.item<Organization>('/commercial/admin/organization');
  }

  update(body: OrganizationUpdate): Observable<Organization> {
    return this.api.patch<Organization>('/commercial/admin/organization', body);
  }
}
