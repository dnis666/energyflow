import { Controller, Get, Inject } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Roles } from '../auth/decorators.js';
import { Perm } from '../auth/permissions.js';
import { notFound } from '../common/problem.js';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { STORE, type IntelligenceStore } from '../store/store.js';

@ApiTags('Evaluations')
@ApiBearerAuth()
@Controller('api/v1/intelligence/evaluations')
export class EvaluationsController {
  constructor(
    @Inject(STORE) private readonly store: IntelligenceStore,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get('latest')
  @Roles(...Perm.EVAL_READ)
  @ApiOperation({ summary: 'Latest offline evaluation run (from the database, or the newest eval/results/*.json file)' })
  async latest() {
    const fromDb = await this.store.latestEvaluation().catch(() => null);
    if (fromDb) return { source: 'database', ...fromDb };
    let files: string[];
    try {
      files = readdirSync(this.config.evalResultsDir).filter((f) => f.endsWith('.json')).sort();
    } catch {
      files = [];
    }
    const last = files.at(-1);
    if (!last) throw notFound('evaluation run');
    return { source: `eval/results/${last}`, ...JSON.parse(readFileSync(join(this.config.evalResultsDir, last), 'utf8')) };
  }
}
