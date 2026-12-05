import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { of } from 'rxjs';
import { Answer, IntelligenceApi } from '../../core/api/intelligence.api';
import { competenceRange, currentCompetence, formatCompetence, formatDateTime, shiftCompetence } from '../../core/format/format';
import { toApiError } from '../../core/http/api-error';
import { SHARED } from '../../shared/shared';
import { AnswerView } from './answer-view';

interface Turn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  answer: Answer | null;
  error?: unknown;
  createdAt: string | null;
}

const EXAMPLES = [
  'Quais clientes apresentam o maior risco financeiro?',
  'Quais faturas exigem atenção imediata?',
  'Por que a receita caiu no último mês?',
  'Quais contratos têm a menor rentabilidade?',
  'Quais contratos podem ultrapassar o volume contratado?',
  'Quais oportunidades devo priorizar no pipeline?',
  'Quais clientes têm maior risco de churn?',
  'Qual a projeção de receita para os próximos meses?',
  'Como funciona a flexibilidade de volume nos contratos?',
];

@Component({
  selector: 'ef-assistant',
  imports: [...SHARED, FormsModule, AnswerView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ef-page-header
      title="Assistente de IA"
      eyebrow="Inteligência"
      subtitle="Perguntas sobre os dados da sua organização. Toda resposta cita as fontes consultadas; ações sugeridas exigem aprovação humana."
    >
      <button header-actions type="button" class="ef-btn ef-btn--secondary" (click)="newConversation()"><ef-icon name="plus" [size]="16" /> Nova conversa</button>
    </ef-page-header>

    <div class="layout">
      <aside class="ef-panel history" aria-label="Conversas anteriores">
        <header class="ef-panel__header"><h2 class="ef-panel__title">Conversas</h2></header>
        @if (conversations.error()) {
          <div class="ef-panel__body"><ef-error-state [error]="conversations.error()" [compact]="true" (retry)="conversations.reload()" /></div>
        } @else if (conversations.isLoading() && !conversations.hasValue()) {
          <div class="ef-panel__body"><ef-skeleton kind="list" [rows]="6" /></div>
        } @else if (!convItems().length) {
          <ef-empty-state title="Nenhuma conversa ainda" message="Faça uma pergunta para começar." icon="message" />
        } @else {
          <ul>
            @for (c of convItems(); track c.id) {
              <li>
                <button type="button" [class.active]="c.id === conversationId()" (click)="open(c.id)" [attr.aria-current]="c.id === conversationId() ? 'true' : null">
                  <span class="t">{{ c.title }}</span>
                  <span class="d">{{ dt(c.updatedAt) }}</span>
                </button>
              </li>
            }
          </ul>
        }
      </aside>

      <section class="ef-panel chat" aria-label="Conversa">
        <div class="thread" #thread aria-live="polite">
          @if (history.error()) {
            <ef-error-state [error]="history.error()" [compact]="true" (retry)="history.reload()" />
          } @else if (history.isLoading()) {
            <ef-skeleton kind="list" [rows]="4" />
          } @else if (!turns().length) {
            <div class="intro">
              <h2>O que você quer analisar?</h2>
              <p>As respostas usam somente dados obtidos dos serviços de energia, financeiro e comercial, com o seu perfil de acesso. Exemplos:</p>
              <div class="examples">
                @for (q of examples; track q) {
                  <button type="button" class="ef-btn ef-btn--secondary ef-btn--sm" (click)="ask(q)" [disabled]="pending()">{{ q }}</button>
                }
              </div>
            </div>
          } @else {
            @for (t of turns(); track t.id) {
              @if (t.role === 'user') {
                <div class="turn user">
                  <p class="bubble">{{ t.content }}</p>
                </div>
              } @else {
                <article class="turn assistant">
                  @if (t.error) {
                    <ef-error-state [error]="t.error" [compact]="true" [retryable]="false" />
                  } @else if (t.answer) {
                    <ef-answer-view [answer]="t.answer" />
                  } @else {
                    <p class="plain">{{ t.content }}</p>
                  }
                </article>
              }
            }
            @if (pending()) {
              <div class="turn assistant pending" role="status"><span class="dot"></span><span class="dot"></span><span class="dot"></span> Consultando os serviços…</div>
            }
          }
        </div>

        <form class="composer" (ngSubmit)="ask(question)">
          <label class="sr-only" for="ef-question">Pergunta</label>
          <textarea
            id="ef-question"
            class="ef-input"
            rows="2"
            name="question"
            [(ngModel)]="question"
            placeholder="Pergunte, por exemplo: quais faturas exigem atenção imediata?"
            maxlength="1000"
            (keydown.enter)="onEnter($event)"
            [disabled]="pending()"
          ></textarea>
          <div class="row">
            <label class="ef-field inline">
              <span class="ef-field__label">Competência</span>
              <select class="ef-select-native" name="competence" [(ngModel)]="competence">
                <option value="">Automática</option>
                @for (c of competences; track c) {
                  <option [value]="c">{{ comp(c) }}</option>
                }
              </select>
            </label>
            <span class="hint">Enter envia · Shift+Enter quebra linha</span>
            <button type="submit" class="ef-btn ef-btn--primary" [disabled]="pending() || question.trim().length < 2"><ef-icon name="send" [size]="16" /> Enviar</button>
          </div>
        </form>
      </section>
    </div>
  `,
  styles: `
    .layout { display: grid; grid-template-columns: 280px minmax(0, 1fr); gap: var(--ef-space-4); align-items: start; }
    @media (max-width: 1024px) { .layout { grid-template-columns: 1fr; } .history { max-height: 240px; } }
    .history { position: sticky; top: var(--ef-space-4); max-height: calc(100vh - 200px); display: flex; flex-direction: column; overflow: hidden; }
    .history ul { list-style: none; margin: 0; padding: var(--ef-space-1); overflow-y: auto; }
    .history button { width: 100%; display: flex; flex-direction: column; gap: 2px; text-align: left; padding: var(--ef-space-2) var(--ef-space-3); border: 0; background: transparent; border-radius: var(--ef-radius-sm); cursor: pointer; color: var(--ef-color-text-primary); font: inherit; }
    .history button:hover { background: var(--ef-color-surface-hover); }
    .history button.active { background: var(--ef-color-surface-selected); }
    .history .t { font-size: var(--ef-text-sm); font-weight: var(--ef-weight-medium); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .history .d { font-size: var(--ef-text-xs); color: var(--ef-color-text-muted); }
    .chat { display: flex; flex-direction: column; min-height: calc(100vh - 200px); }
    .thread { position: relative; flex: 1; padding: var(--ef-space-4) var(--ef-space-5); display: flex; flex-direction: column; gap: var(--ef-space-4); overflow-y: auto; max-height: calc(100vh - 330px); min-height: 360px; }
    .intro h2 { margin: 0 0 var(--ef-space-2); font-size: var(--ef-text-lg); font-weight: var(--ef-weight-semibold); }
    .intro p { margin: 0 0 var(--ef-space-3); color: var(--ef-color-text-secondary); max-width: 70ch; }
    .examples { display: flex; flex-wrap: wrap; gap: var(--ef-space-2); }
    .turn.user { display: flex; justify-content: flex-end; }
    .bubble { margin: 0; max-width: 70%; padding: var(--ef-space-2) var(--ef-space-3); background: var(--ef-color-surface-selected); border-radius: var(--ef-radius-md); color: var(--ef-color-text-primary); white-space: pre-wrap; }
    .turn.assistant { border-left: 2px solid var(--ef-color-accent); padding-left: var(--ef-space-4); }
    .plain { margin: 0; white-space: pre-wrap; }
    .pending { display: flex; align-items: center; gap: 4px; color: var(--ef-color-text-muted); font-size: var(--ef-text-sm); }
    .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--ef-color-text-muted); animation: pulse 1.2s infinite ease-in-out; }
    .dot:nth-child(2) { animation-delay: 0.2s; }
    .dot:nth-child(3) { animation-delay: 0.4s; margin-right: 6px; }
    @keyframes pulse { 0%, 80%, 100% { opacity: 0.25; } 40% { opacity: 1; } }
    @media (prefers-reduced-motion: reduce) { .dot { animation: none; } }
    .composer { border-top: 1px solid var(--ef-color-border); padding: var(--ef-space-3) var(--ef-space-4); display: flex; flex-direction: column; gap: var(--ef-space-2); }
    .composer textarea { width: 100%; resize: vertical; min-height: 56px; font: inherit; }
    .row { display: flex; align-items: center; gap: var(--ef-space-3); flex-wrap: wrap; }
    .inline select { width: auto; min-width: 140px; }
    .inline { display: flex; flex-direction: row; white-space: nowrap; align-items: center; gap: var(--ef-space-2); }
    .hint { flex: 1; font-size: var(--ef-text-xs); color: var(--ef-color-text-muted); }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
  `,
})
export class AssistantPage {
  private readonly api = inject(IntelligenceApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly threadEl = viewChild<ElementRef<HTMLElement>>('thread');

  protected readonly examples = EXAMPLES;
  protected readonly competences = competenceRange(shiftCompetence(currentCompetence(), -24), currentCompetence()).reverse();
  protected question = '';
  protected competence = '';

  protected readonly conversationId = signal<string | null>(this.route.snapshot.queryParamMap.get('conversa'));
  protected readonly pending = signal(false);
  /** Turns added in this session after the conversation was loaded. */
  private readonly local = signal<Turn[]>([]);

  protected readonly conversations = rxResource({ stream: () => this.api.conversations({ page: 0, size: 50 }) });
  protected readonly convItems = computed(() => (this.conversations.hasValue() ? (this.conversations.value()?.items ?? []) : []));

  /** Loaded only when the user opens a conversation; a conversation just created in this session is already in `local`. */
  private readonly loadId = signal<string | null>(this.conversationId());
  protected readonly history = rxResource({
    params: () => this.loadId(),
    stream: ({ params }) => (params ? this.api.conversation(params) : of(null)),
  });

  protected readonly turns = computed<Turn[]>(() => {
    const loaded = this.history.hasValue() ? (this.history.value()?.messages ?? []) : [];
    return [
      ...loaded.map((m) => ({ id: m.id, role: m.role, content: m.content, answer: m.answer, createdAt: m.createdAt })),
      ...this.local(),
    ];
  });

  protected open(id: string): void {
    if (this.pending()) return;
    this.local.set([]);
    this.conversationId.set(id);
    this.loadId.set(id);
    this.router.navigate([], { queryParams: { conversa: id }, replaceUrl: true });
  }

  protected newConversation(): void {
    if (this.pending()) return;
    this.local.set([]);
    this.conversationId.set(null);
    this.loadId.set(null);
    this.router.navigate([], { queryParams: {}, replaceUrl: true });
  }

  protected onEnter(e: Event): void {
    const k = e as KeyboardEvent;
    if (k.shiftKey || k.isComposing) return;
    k.preventDefault();
    this.ask(this.question);
  }

  protected ask(text: string): void {
    const question = text.trim();
    if (question.length < 2 || this.pending()) return;
    const stamp = Date.now();
    this.local.update((t) => [...t, { id: `u-${stamp}`, role: 'user', content: question, answer: null, createdAt: new Date().toISOString() }]);
    this.question = '';
    this.pending.set(true);
    this.scrollSoon();
    this.api
      .ask({
        question,
        conversationId: this.conversationId() ?? undefined,
        context: this.competence ? { competence: this.competence } : undefined,
      })
      .subscribe({
        next: (answer) => {
          this.local.update((t) => [...t, { id: `a-${stamp}`, role: 'assistant', content: answer.answer, answer, createdAt: null }]);
          if (!this.conversationId()) {
            this.conversationId.set(answer.conversationId);
            this.router.navigate([], { queryParams: { conversa: answer.conversationId }, replaceUrl: true });
          }
          this.pending.set(false);
          this.conversations.reload();
          this.scrollSoon();
        },
        error: (err) => {
          const e = toApiError(err);
          this.local.update((t) => [...t, { id: `e-${stamp}`, role: 'assistant', content: '', answer: null, error: e, createdAt: null }]);
          if (!this.question) this.question = question;
          this.pending.set(false);
          this.scrollSoon();
        },
      });
  }

  /** Scrolls to the bottom while waiting, and to the start of the newest answer once it arrives. */
  private scrollSoon(): void {
    setTimeout(() => {
      const el = this.threadEl()?.nativeElement;
      if (!el) return;
      const turns = el.querySelectorAll<HTMLElement>('.turn');
      const last = turns[turns.length - 1];
      if (!this.pending() && last?.classList.contains('assistant')) el.scrollTop = Math.max(0, last.offsetTop - 16);
      else el.scrollTop = el.scrollHeight;
    });
  }

  protected dt(v: string): string {
    return formatDateTime(v);
  }
  protected comp(v: string): string {
    return formatCompetence(v);
  }
}
