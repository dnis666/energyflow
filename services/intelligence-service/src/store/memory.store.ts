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
import { randomUUID } from 'node:crypto';

/** In-process store for tests and the offline evaluation runner. */
export class MemoryStore implements IntelligenceStore {
  conversations = new Map<string, ConversationRecord>();
  messages: MessageRecord[] = [];
  usage: UsageRecordRow[] = [];
  actions = new Map<string, SuggestedActionRecord>();
  evaluations: EvaluationRunRecord[] = [];

  async upsertConversation(c: { id: string; orgId: string; userId: string; title: string }): Promise<ConversationRecord> {
    const now = new Date();
    const existing = this.conversations.get(c.id);
    const rec = existing ? { ...existing, updatedAt: now } : { ...c, createdAt: now, updatedAt: now };
    this.conversations.set(c.id, rec);
    return rec;
  }

  async findConversation(orgId: string, id: string) {
    const c = this.conversations.get(id);
    return c && c.orgId === orgId ? c : null;
  }

  async listConversations(orgId: string, userId: string | null, skip: number, take: number): Promise<Paged<ConversationRecord>> {
    const all = [...this.conversations.values()].filter((c) => c.orgId === orgId && (!userId || c.userId === userId)).sort((a, b) => +b.updatedAt - +a.updatedAt);
    return { items: all.slice(skip, skip + take), total: all.length };
  }

  async addMessage(m: Omit<MessageRecord, 'createdAt'>) {
    this.messages.push({ ...m, createdAt: new Date(Date.now() + this.messages.length) });
  }

  async listMessages(orgId: string, conversationId: string, take = 200) {
    return this.messages.filter((m) => m.orgId === orgId && m.conversationId === conversationId).slice(-take);
  }

  async recordUsage(u: UsageRecordInput) {
    this.usage.push({ ...u, id: randomUUID(), createdAt: new Date() });
  }

  async listUsage(orgId: string, from: Date, to: Date) {
    return this.usage.filter((u) => u.orgId === orgId && u.createdAt >= from && u.createdAt < to);
  }

  async createActions(list: Parameters<IntelligenceStore['createActions']>[0]) {
    return list.map((a) => {
      const rec: SuggestedActionRecord = { ...a, status: 'PENDING', decidedBy: null, decidedAt: null, decisionNote: null, createdAt: new Date(), version: 0 };
      this.actions.set(a.id, rec);
      return rec;
    });
  }

  async findAction(orgId: string, id: string) {
    const a = this.actions.get(id);
    return a && a.orgId === orgId ? a : null;
  }

  async findPendingByTarget(orgId: string, type: string, targetKind: string, targetId: string) {
    return [...this.actions.values()].find((a) => a.orgId === orgId && a.type === type && a.targetKind === targetKind && a.targetId === targetId && a.status === 'PENDING') ?? null;
  }

  async listActions(orgId: string, filter: { status?: ActionStatus; createdBy?: string }, skip: number, take: number) {
    const all = [...this.actions.values()]
      .filter((a) => a.orgId === orgId && (!filter.status || a.status === filter.status) && (!filter.createdBy || a.createdBy === filter.createdBy))
      .sort((a, b) => +b.createdAt - +a.createdAt);
    return { items: all.slice(skip, skip + take), total: all.length };
  }

  async decideAction(orgId: string, id: string, version: number, d: { status: 'APPROVED' | 'REJECTED'; decidedBy: string; note: string | null }) {
    const a = this.actions.get(id);
    if (!a || a.orgId !== orgId || a.status !== 'PENDING' || a.version !== version) return null;
    const next = { ...a, status: d.status, decidedBy: d.decidedBy, decisionNote: d.note, decidedAt: new Date(), version: a.version + 1 };
    this.actions.set(id, next);
    return next;
  }

  async saveEvaluation(r: EvaluationRunRecord) {
    this.evaluations.push(r);
  }

  async latestEvaluation() {
    return this.evaluations.at(-1) ?? null;
  }

  async ping() {
    return true;
  }
}
