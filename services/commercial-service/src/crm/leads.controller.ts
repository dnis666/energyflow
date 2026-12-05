import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { Perm } from '../auth/permissions.js';
import type { Principal } from '../auth/principal.js';
import { ReassignDto } from '../common/dto.js';
import { UuidPipe } from '../common/uuid.pipe.js';
import { CreateLeadDto, DisqualifyLeadDto, LeadQueryDto, QualifyLeadDto, UpdateLeadDto } from './leads.dto.js';
import { LeadsService } from './leads.service.js';

@ApiTags('CRM - Leads')
@ApiBearerAuth()
@Controller('leads')
export class LeadsController {
  constructor(private readonly leads: LeadsService) {}

  @Get()
  @Roles(...Perm.PIPELINE_READ)
  list(@CurrentUser() user: Principal, @Query() q: LeadQueryDto) {
    return this.leads.list(user, q);
  }

  @Get(':id')
  @Roles(...Perm.PIPELINE_READ)
  get(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string) {
    return this.leads.get(user, id);
  }

  @Post()
  @Roles(...Perm.PIPELINE_WRITE)
  create(@CurrentUser() user: Principal, @Body() dto: CreateLeadDto) {
    return this.leads.create(user, dto);
  }

  @Patch(':id')
  @Roles(...Perm.PIPELINE_WRITE)
  update(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string, @Body() dto: UpdateLeadDto) {
    return this.leads.update(user, id, dto);
  }

  @Post(':id/qualify')
  @HttpCode(200)
  @Roles(...Perm.PIPELINE_WRITE)
  qualify(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string, @Body() dto: QualifyLeadDto) {
    return this.leads.qualify(user, id, dto);
  }

  @Post(':id/disqualify')
  @HttpCode(200)
  @Roles(...Perm.PIPELINE_WRITE)
  disqualify(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string, @Body() dto: DisqualifyLeadDto) {
    return this.leads.disqualify(user, id, dto);
  }

  @Post(':id/reassign')
  @HttpCode(200)
  @Roles(...Perm.PIPELINE_MANAGE)
  reassign(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string, @Body() dto: ReassignDto) {
    return this.leads.reassign(user, id, dto.ownerId);
  }
}
