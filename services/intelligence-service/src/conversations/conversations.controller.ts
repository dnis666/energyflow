import { Controller, Get, Inject, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { Perm } from '../auth/permissions.js';
import { hasAnyRole, type Principal } from '../auth/principal.js';
import { notFound } from '../common/problem.js';
import { PageQueryDto } from '../common/pagination.js';
import { STORE, type IntelligenceStore } from '../store/store.js';

@ApiTags('Conversations')
@ApiBearerAuth()
@Controller('api/v1/intelligence/conversations')
export class ConversationsController {
  constructor(@Inject(STORE) private readonly store: IntelligenceStore) {}

  @Get()
  @Roles(...Perm.ASK)
  @ApiOperation({ summary: "Caller's conversations (ADMIN/AUDITOR see the whole organization), newest first" })
  async list(@CurrentUser() user: Principal, @Query() q: PageQueryDto) {
    const page = q.page ?? 0;
    const size = q.size ?? 20;
    const orgWide = hasAnyRole(user, Perm.ORG_WIDE_HISTORY);
    const res = await this.store.listConversations(user.orgId, orgWide ? null : user.userId, page * size, size);
    return { items: res.items, page, size, total: res.total };
  }

  @Get(':id')
  @Roles(...Perm.ASK)
  @ApiOperation({ summary: 'Conversation with its messages (assistant messages carry the full structured answer)' })
  async get(@CurrentUser() user: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    const c = await this.store.findConversation(user.orgId, id);
    if (!c || (c.userId !== user.userId && !hasAnyRole(user, Perm.ORG_WIDE_HISTORY))) throw notFound('conversation', id);
    return { ...c, messages: await this.store.listMessages(user.orgId, id) };
  }
}
