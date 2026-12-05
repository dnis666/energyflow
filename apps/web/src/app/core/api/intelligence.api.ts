import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiClient, Competence, Decimal, IsoDate, IsoDateTime, Page, PageQuery, Uuid } from './api-client';

/** intelligence-service (NestJS) — /api/v1/intelligence. Shapes from packages/api-contracts/intelligence-service.openapi.json. */

export type Severity = 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type AnswerOutcome =
  | 'ANSWERED'
  | 'PARTIAL'
  | 'REFUSED_INJECTION'
  | 'REFUSED_ROLE'
  | 'REFUSED_ACTION'
  | 'REFUSED_CROSS_TENANT'
  | 'OUT_OF_SCOPE';

export interface Finding {
  title: string;
  detail: string;
  severity: Severity;
}

export interface AnswerSource {
  service: string;
  endpoint: string;
  retrievedAt: IsoDateTime;
  recordIds: string[];
}

export interface SuggestedActionProposal {
  id?: Uuid;
  type: string;
  description: string;
  requiresApproval: true;
  status?: 'PENDING';
  target?: { kind: string; id: string };
}

export interface AnswerUsage {
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  costUsd: Decimal;
}

export interface AnswerTable {
  columns: string[];
  rows: (string | number | boolean | null)[][];
}

export interface AnswerSeries {
  name: string;
  points: { x: string; y: Decimal | number | null }[];
}

export interface AnswerData {
  table?: AnswerTable;
  series?: AnswerSeries[];
  citations?: { file: string; heading: string; score: number }[];
  sections?: Record<string, AnswerTable | AnswerSeries[] | null>;
  [key: string]: unknown;
}

export interface Answer {
  answer: string;
  intent: string;
  confidence: number;
  findings: Finding[];
  data: AnswerData;
  sources: AnswerSource[];
  suggestedActions: SuggestedActionProposal[];
  usage: AnswerUsage;
  conversationId: Uuid;
  outcome: AnswerOutcome;
  degraded?: boolean;
}

export interface AskRequest {
  question: string;
  conversationId?: Uuid;
  context?: { competence?: Competence; limit?: number };
}

export interface Conversation {
  id: Uuid;
  userId: string;
  title: string;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

export interface ConversationMessage {
  id: Uuid;
  conversationId: Uuid;
  role: 'user' | 'assistant';
  content: string;
  intent: string | null;
  answer: Answer | null;
  createdAt: IsoDateTime;
}

export interface SuggestedAction {
  id: Uuid;
  createdBy: string;
  conversationId: Uuid | null;
  type: string;
  description: string;
  targetKind: string | null;
  targetId: string | null;
  approverRoles: string[];
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  decidedBy: string | null;
  decidedAt: IsoDateTime | null;
  decisionNote: string | null;
  createdAt: IsoDateTime;
  version: number;
  requiresApproval: boolean;
  executionNote: string;
}

export interface UsageAggregate {
  requests: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: Decimal;
  avgLatencyMs: number;
}

export interface AiUsage {
  from: IsoDate;
  to: IsoDate;
  totals: UsageAggregate;
  byDay: Record<string, UsageAggregate>;
  byIntent: Record<string, UsageAggregate>;
  byModel: Record<string, UsageAggregate>;
  byOutcome: Record<string, UsageAggregate>;
  byUser: Record<string, UsageAggregate>;
  budgetToday: { date: IsoDate; tokensUsed: number; tokensLimit: number; costUsdUsed: Decimal; costUsdLimit: Decimal; exhausted: boolean };
  limits: { userRequestsPerMinute: number; dailyTokensPerOrg: number; dailyCostUsdPerOrg: number };
}

export type EvaluationRun = Record<string, unknown> & {
  startedAt?: IsoDateTime;
  finishedAt?: IsoDateTime;
  mode?: string;
  provider?: string;
  total?: number;
  passed?: number;
  passRate?: Decimal;
};

@Injectable({ providedIn: 'root' })
export class IntelligenceApi {
  private readonly api = inject(ApiClient);

  ask(body: AskRequest): Observable<Answer> {
    return this.api.post('/intelligence/ask', body);
  }

  dailySummary(): Observable<Answer> {
    return this.api.list('/intelligence/summaries/daily');
  }

  conversations(q: PageQuery = {}): Observable<Page<Conversation>> {
    return this.api.list('/intelligence/conversations', { ...q });
  }

  conversation(id: string): Observable<Conversation & { messages: ConversationMessage[] }> {
    return this.api.item(`/intelligence/conversations/${id}`);
  }

  suggestedActions(q: PageQuery & { status?: string } = {}): Observable<Page<SuggestedAction>> {
    return this.api.list('/intelligence/suggested-actions', { ...q });
  }

  approveAction(id: string, note?: string): Observable<SuggestedAction> {
    return this.api.post(`/intelligence/suggested-actions/${id}/approve`, { note });
  }

  rejectAction(id: string, note?: string): Observable<SuggestedAction> {
    return this.api.post(`/intelligence/suggested-actions/${id}/reject`, { note });
  }

  usage(q: { from?: IsoDate; to?: IsoDate } = {}): Observable<AiUsage> {
    return this.api.list('/intelligence/usage', { ...q });
  }

  latestEvaluation(): Observable<EvaluationRun> {
    return this.api.list('/intelligence/evaluations/latest');
  }
}
