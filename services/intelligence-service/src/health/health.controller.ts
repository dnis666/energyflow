import { Controller, Get, HttpStatus, Inject, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../auth/decorators.js';
import { KnowledgeBaseService } from '../knowledge/knowledge-base.service.js';
import { STORE, type IntelligenceStore } from '../store/store.js';
import { COUNTERS, type CounterStore } from '../usage/counters.js';
import { AssistantService } from '../assistant/assistant.service.js';

@ApiExcludeController()
@Public()
@Controller('health')
export class HealthController {
  constructor(
    @Inject(STORE) private readonly store: IntelligenceStore,
    @Inject(COUNTERS) private readonly counters: CounterStore,
    private readonly kb: KnowledgeBaseService,
    private readonly assistant: AssistantService,
  ) {}

  @Get()
  live() {
    return { status: 'UP' };
  }

  @Get('ready')
  async ready(@Res({ passthrough: true }) res: Response) {
    const db = await this.store.ping().catch(() => false);
    const redis = await this.counters.ping().catch(() => false);
    const status = db ? 'UP' : 'DOWN';
    if (!db) res.status(HttpStatus.SERVICE_UNAVAILABLE);
    return {
      status,
      components: {
        database: db ? 'UP' : 'DOWN',
        redis: redis ? 'UP' : 'DEGRADED (in-process counters)',
        knowledgeBase: this.kb.stats,
        llm: this.assistant.providerInfo,
      },
    };
  }
}
