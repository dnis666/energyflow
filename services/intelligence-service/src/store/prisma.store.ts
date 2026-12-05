import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { Prisma, PrismaClient } from '../generated/prisma/client.js';
import type {
  ActionStatus,
  ConversationRecord,
  EvaluationRunRecord,
  IntelligenceStore,
  MessageRecord,
  Paged,
  SuggestedActionRecord,
  UsageRecordInput,
  UsageRecordRow,
} from './store.js';

@Injectable()
export class PrismaStore implements IntelligenceStore, OnModuleDestroy {
  readonly prisma: PrismaClient;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: config.databaseUrl, max: Number(process.env.DB_POOL_MAX ?? 10) }) });
  }

  async onModuleDestroy(): Promise<void> {
    await this.prisma.$disconnect();
  }

  upsertConversation(c: { id: string; orgId: string; userId: string; title: string }): Promise<ConversationRecord> {
    return this.prisma.conversation.upsert({ where: { id: c.id }, create: c, update: { updatedAt: new Date() } });
  }

  findConversation(orgId: string, id: string) {
    return this.prisma.conversation.findFirst({ where: { id, orgId } });
  }

  async listConversations(orgId: string, userId: string | null, skip: number, take: number): Promise<Paged<ConversationRecord>> {
    const where = { orgId, ...(userId ? { userId } : {}) };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.conversation.findMany({ where, orderBy: { updatedAt: 'desc' }, skip, take }),
      this.prisma.conversation.count({ where }),
    ]);
    return { items, total };
  }

  async addMessage(m: Omit<MessageRecord, 'createdAt'>): Promise<void> {
    await this.prisma.message.create({ data: { ...m, answer: (m.answer ?? Prisma.JsonNull) as Prisma.InputJsonValue } });
  }

  async listMessages(orgId: string, conversationId: string, take = 200): Promise<MessageRecord[]> {
    const rows = await this.prisma.message.findMany({ where: { orgId, conversationId }, orderBy: { createdAt: 'desc' }, take });
    return rows.reverse().map((r) => ({ ...r, role: r.role as 'user' | 'assistant' }));
  }

  async recordUsage(u: UsageRecordInput): Promise<void> {
    await this.prisma.usageRecord.create({ data: { id: crypto.randomUUID(), ...u, costUsd: new Prisma.Decimal(u.costUsd) } });
  }

  async listUsage(orgId: string, from: Date, to: Date): Promise<UsageRecordRow[]> {
    const rows = await this.prisma.usageRecord.findMany({ where: { orgId, createdAt: { gte: from, lt: to } }, orderBy: { createdAt: 'asc' }, take: 50_000 });
    return rows.map((r) => ({ ...r, costUsd: r.costUsd.toFixed(6) }));
  }

  async createActions(list: Parameters<IntelligenceStore['createActions']>[0]): Promise<SuggestedActionRecord[]> {
    if (!list.length) return [];
    await this.prisma.suggestedAction.createMany({ data: list });
    const rows = await this.prisma.suggestedAction.findMany({ where: { id: { in: list.map((a) => a.id) } } });
    return list.map((a) => rows.find((r) => r.id === a.id)!) as SuggestedActionRecord[];
  }

  async findAction(orgId: string, id: string): Promise<SuggestedActionRecord | null> {
    return (await this.prisma.suggestedAction.findFirst({ where: { id, orgId } })) as SuggestedActionRecord | null;
  }

  async findPendingByTarget(orgId: string, type: string, targetKind: string, targetId: string): Promise<SuggestedActionRecord | null> {
    return (await this.prisma.suggestedAction.findFirst({ where: { orgId, type, targetKind, targetId, status: 'PENDING' } })) as SuggestedActionRecord | null;
  }

  async listActions(orgId: string, filter: { status?: ActionStatus; createdBy?: string }, skip: number, take: number): Promise<Paged<SuggestedActionRecord>> {
    const where = { orgId, ...(filter.status ? { status: filter.status } : {}), ...(filter.createdBy ? { createdBy: filter.createdBy } : {}) };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.suggestedAction.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }),
      this.prisma.suggestedAction.count({ where }),
    ]);
    return { items: items as SuggestedActionRecord[], total };
  }

  async decideAction(orgId: string, id: string, version: number, d: { status: 'APPROVED' | 'REJECTED'; decidedBy: string; note: string | null }) {
    const res = await this.prisma.suggestedAction.updateMany({
      where: { id, orgId, status: 'PENDING', version },
      data: { status: d.status, decidedBy: d.decidedBy, decisionNote: d.note, decidedAt: new Date(), version: { increment: 1 } },
    });
    if (res.count !== 1) return null;
    return this.findAction(orgId, id);
  }

  async saveEvaluation(r: EvaluationRunRecord): Promise<void> {
    await this.prisma.evaluationRun.create({ data: { ...r, passRate: new Prisma.Decimal(r.passRate), report: r.report as Prisma.InputJsonValue } });
  }

  async latestEvaluation(): Promise<EvaluationRunRecord | null> {
    const r = await this.prisma.evaluationRun.findFirst({ orderBy: { finishedAt: 'desc' } });
    return r ? { ...r, passRate: r.passRate.toFixed(4) } : null;
  }

  async ping(): Promise<boolean> {
    await this.prisma.$queryRaw`SELECT 1`;
    return true;
  }
}
