import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { Perm } from '../auth/permissions.js';
import type { Principal } from '../auth/principal.js';
import { ReassignDto } from '../common/dto.js';
import { UuidPipe } from '../common/uuid.pipe.js';
import { BoardQueryDto, CreateOpportunityDto, MoveOpportunityDto, OpportunityQueryDto, PeriodQueryDto, UpdateOpportunityDto } from './pipeline.dto.js';
import { PipelineService } from './pipeline.service.js';

@ApiTags('Inside Sales - Pipeline')
@ApiBearerAuth()
@Controller()
export class PipelineController {
  constructor(private readonly pipeline: PipelineService) {}

  /** Kanban board grouped by stage with per-column totals. */
  @Get('pipeline/board')
  @Roles(...Perm.PIPELINE_READ)
  board(@CurrentUser() user: Principal, @Query() q: BoardQueryDto) {
    return this.pipeline.board(user, q);
  }

  /** Stage funnel/conversion for opportunities created in the period. */
  @Get('pipeline/conversion')
  @Roles(...Perm.PIPELINE_READ)
  conversion(@CurrentUser() user: Principal, @Query() q: PeriodQueryDto) {
    return this.pipeline.conversion(user, q);
  }

  @Get('opportunities')
  @Roles(...Perm.PIPELINE_READ)
  list(@CurrentUser() user: Principal, @Query() q: OpportunityQueryDto) {
    return this.pipeline.list(user, q);
  }

  @Get('opportunities/:id')
  @Roles(...Perm.PIPELINE_READ)
  get(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string) {
    return this.pipeline.view(user, id);
  }

  @Get('opportunities/:id/history')
  @Roles(...Perm.PIPELINE_READ)
  history(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string) {
    return this.pipeline.history(user, id);
  }

  @Post('opportunities')
  @Roles(...Perm.PIPELINE_WRITE)
  create(@CurrentUser() user: Principal, @Body() dto: CreateOpportunityDto) {
    return this.pipeline.create(user, dto);
  }

  @Patch('opportunities/:id')
  @Roles(...Perm.PIPELINE_WRITE)
  update(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string, @Body() dto: UpdateOpportunityDto) {
    return this.pipeline.update(user, id, dto);
  }

  /** Drag-and-drop move (stage + position). 409 on stale version or concurrent move; 422 on invalid transition. */
  @Post('opportunities/:id/move')
  @HttpCode(200)
  @Roles(...Perm.PIPELINE_WRITE)
  move(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string, @Body() dto: MoveOpportunityDto) {
    return this.pipeline.move(user, id, dto);
  }

  @Post('opportunities/:id/reassign')
  @HttpCode(200)
  @Roles(...Perm.PIPELINE_MANAGE)
  reassign(@CurrentUser() user: Principal, @Param('id', UuidPipe) id: string, @Body() dto: ReassignDto) {
    return this.pipeline.reassign(user, id, dto.ownerId);
  }
}
