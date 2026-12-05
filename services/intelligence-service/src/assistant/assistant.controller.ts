import { Body, Controller, Get, HttpCode, Inject, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import { Caller, Roles } from '../auth/decorators.js';
import { Perm } from '../auth/permissions.js';
import type { CallerContext } from '../auth/principal.js';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import type { AssistantAnswer } from './answer.js';
import { AnswerDto, AskDto } from './assistant.dto.js';
import { AssistantService } from './assistant.service.js';

@ApiTags('Assistant')
@ApiBearerAuth()
@Controller('api/v1/intelligence')
export class AssistantController {
  private readonly summaryCache = new Map<string, { at: number; value: AssistantAnswer }>();

  constructor(
    private readonly assistant: AssistantService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Post('ask')
  @HttpCode(200)
  @Roles(...Perm.ASK)
  @ApiOperation({ summary: 'Ask a question in Portuguese; answers are grounded on read-only tool calls made with the caller token' })
  @ApiOkResponse({ type: AnswerDto })
  @ApiTooManyRequestsResponse({ description: 'Per-user rate limit or per-org daily AI budget exceeded (problem+json, Retry-After)' })
  ask(@Caller() caller: CallerContext, @Body() body: AskDto): Promise<AssistantAnswer> {
    return this.assistant.ask(caller, { question: body.question, conversationId: body.conversationId, context: body.context });
  }

  @Get('summaries/daily')
  @Roles(...Perm.SUMMARY)
  @ApiOperation({ summary: 'Executive daily summary (sections filtered by the caller roles; cached per org+roles for SUMMARY_CACHE_TTL_SECONDS)' })
  @ApiOkResponse({ type: AnswerDto })
  async daily(@Caller() caller: CallerContext): Promise<AssistantAnswer> {
    const key = `${caller.principal.orgId}:${[...caller.principal.roles].sort().join(',')}:${this.assistant.referenceDate()}`;
    const hit = this.summaryCache.get(key);
    if (hit && Date.now() - hit.at < this.config.summaryCacheTtlSeconds * 1000) return hit.value;
    const value = await this.assistant.ask(caller, { question: 'Resumo executivo do dia', forceIntent: 'EXECUTIVE_SUMMARY' });
    this.summaryCache.set(key, { at: Date.now(), value });
    if (this.summaryCache.size > 500) this.summaryCache.delete(this.summaryCache.keys().next().value!);
    return value;
  }
}
