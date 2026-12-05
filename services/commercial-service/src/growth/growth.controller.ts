import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import type { Response } from 'express';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { Perm } from '../auth/permissions.js';
import type { Principal } from '../auth/principal.js';
import { PeriodQueryDto } from '../pipeline/pipeline.dto.js';
import { GrowthService } from './growth.service.js';

export class ForecastQueryDto {
  /** Months ahead (1-24, default 6) */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(24) months?: number;
}

@ApiTags('Growth')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Cache', description: 'HIT or MISS (response header)', required: false })
@Controller('growth')
export class GrowthController {
  constructor(private readonly growth: GrowthService) {}

  /** All growth KPIs for the period (cached in Redis, invalidated on writes). */
  @Get('metrics')
  @Roles(...Perm.GROWTH_READ)
  async metrics(@CurrentUser() user: Principal, @Query() q: PeriodQueryDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.growth.metrics(user, q);
    res.setHeader('X-Cache', r.hit ? 'HIT' : 'MISS');
    return r.value;
  }

  @Get('revenue-forecast')
  @Roles(...Perm.GROWTH_READ)
  async forecast(@CurrentUser() user: Principal, @Query() q: ForecastQueryDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.growth.forecast(user, q.months ?? 6);
    res.setHeader('X-Cache', r.hit ? 'HIT' : 'MISS');
    return r.value;
  }
}
