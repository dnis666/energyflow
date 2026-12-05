import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';
import { TenantPrisma } from './tenant-prisma.service.js';

@Global()
@Module({ providers: [PrismaService, TenantPrisma], exports: [PrismaService, TenantPrisma] })
export class PrismaModule {}
