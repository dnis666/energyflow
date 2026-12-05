import { Global, Module } from '@nestjs/common';
import { AccessAuditService } from './access-audit.service.js';
import { AuditController } from './audit.controller.js';

@Global()
@Module({ providers: [AccessAuditService], controllers: [AuditController], exports: [AccessAuditService] })
export class AuditModule {}
