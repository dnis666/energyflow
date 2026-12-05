export interface ConversationRecord {
  id: string;
  orgId: string;
  userId: string;
  title: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface MessageRecord {
  id: string;
  conversationId: string;
  orgId: string;
  role: 'user' | 'assistant';
  content: string;
  intent: string | null;
  answer: unknown;
  createdAt: Date;
}

export interface UsageRecordInput {
  orgId: string;
  userId: string;
  conversationId: string | null;
  correlationId: string | null;
  intent: string;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  costUsd: string;
  latencyMs: number;
  toolsCalled: string[];
  outcome: string;
}

export interface UsageRecordRow extends UsageRecordInput {
  id: string;
  createdAt: Date;
}

export type ActionStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface SuggestedActionRecord {
  id: string;
  orgId: string;
  createdBy: string;
  conversationId: string | null;
  type: string;
  description: string;
  targetKind: string | null;
  targetId: string | null;
  approverRoles: string[];
  status: ActionStatus;
  decidedBy: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  createdAt: Date;
  version: number;
}

export interface EvaluationRunRecord {
  id: string;
  startedAt: Date;
  finishedAt: Date;
  mode: string;
  provider: string;
  total: number;
  passed: number;
  passRate: string;
  report: unknown;
}

export interface Paged<T> {
  items: T[];
  total: number;
}

/** Persistence port. All reads are scoped by orgId passed from the validated token. */
export interface IntelligenceStore {
  upsertConversation(c: { id: string; orgId: string; userId: string; title: string }): Promise<ConversationRecord>;
  findConversation(orgId: string, id: string): Promise<ConversationRecord | null>;
  listConversations(orgId: string, userId: string | null, skip: number, take: number): Promise<Paged<ConversationRecord>>;
  addMessage(m: Omit<MessageRecord, 'createdAt'>): Promise<void>;
  listMessages(orgId: string, conversationId: string, take?: number): Promise<MessageRecord[]>;
  recordUsage(u: UsageRecordInput): Promise<void>;
  listUsage(orgId: string, from: Date, to: Date): Promise<UsageRecordRow[]>;
  createActions(a: Omit<SuggestedActionRecord, 'status' | 'decidedBy' | 'decidedAt' | 'decisionNote' | 'createdAt' | 'version'>[]): Promise<SuggestedActionRecord[]>;
  findAction(orgId: string, id: string): Promise<SuggestedActionRecord | null>;
  findPendingByTarget(orgId: string, type: string, targetKind: string, targetId: string): Promise<SuggestedActionRecord | null>;
  listActions(orgId: string, filter: { status?: ActionStatus; createdBy?: string }, skip: number, take: number): Promise<Paged<SuggestedActionRecord>>;
  /** Optimistic transition from PENDING; returns null when the action is no longer pending at `version`. */
  decideAction(orgId: string, id: string, version: number, decision: { status: 'APPROVED' | 'REJECTED'; decidedBy: string; note: string | null }): Promise<SuggestedActionRecord | null>;
  saveEvaluation(r: EvaluationRunRecord): Promise<void>;
  latestEvaluation(): Promise<EvaluationRunRecord | null>;
  ping(): Promise<boolean>;
}

export const STORE = Symbol('INTELLIGENCE_STORE');
