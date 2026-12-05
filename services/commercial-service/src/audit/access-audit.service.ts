import { Injectable, Logger } from '@nestjs/common';
import { Principal } from '../auth/principal.js';
import { newId } from '../common/ids.js';
import { currentCorrelationId } from '../common/request-context.js';
import { TenantPrisma } from '../prisma/tenant-prisma.service.js';

export interface PersonalDataAccess {
  resourceType: 'CONTACT' | 'LEAD';
  resourceId: string;
  fields: string[];
}

/** LGPD-oriented access log: every unmasked read of personal contact data is recorded. */
@Injectable()
export class AccessAuditService {
  private readonly logger = new Logger(AccessAuditService.name);

  constructor(private readonly tenant: TenantPrisma) {}

  async record(principal: Principal, accesses: PersonalDataAccess[]): Promise<void> {
    if (!accesses.length) return;
    const correlationId = currentCorrelationId();
    try {
      await this.tenant.forOrg(principal.orgId).personalDataAccessLog.createMany({
        data: accesses.map((a) => ({
          id: newId(),
          orgId: principal.orgId,
          userId: principal.userId,
          username: principal.username,
          resourceType: a.resourceType,
          resourceId: a.resourceId,
          fields: a.fields,
          correlationId,
        })),
      });
    } catch (e) {
      this.logger.error(`failed to write access audit: ${(e as Error).message}`);
    }
  }
}
