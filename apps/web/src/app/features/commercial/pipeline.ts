import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { CdkDrag, CdkDragDrop, CdkDropList, CdkDropListGroup } from '@angular/cdk/drag-drop';
import { MatMenuModule } from '@angular/material/menu';
import { MatSelectModule } from '@angular/material/select';
import { of } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { BoardColumn, CommercialApi, MoveRequest, OPEN_STAGES, Opportunity, Proposal, STAGES, Stage } from '../../core/api/commercial.api';
import { isApiError } from '../../core/http/api-error';
import { debounced } from '../../core/util/signals';
import { formatDecimal, formatMoney, formatMoneyCompact } from '../../core/format/format';
import { Confirm, Toast } from '../../shared/ui/feedback';
import { SHARED } from '../../shared/shared';
import { STAGE_LABEL } from './labels';

interface PendingSign {
  card: Opportunity;
  position: number;
}

/** Mirrors services/commercial-service/src/pipeline/transitions.ts so invalid drops are refused before the request. */
function allowedTargets(from: Stage, canReopen: boolean): Stage[] {
  const i = OPEN_STAGES.indexOf(from);
  if (i < 0) return canReopen ? [...OPEN_STAGES] : [];
  const open = OPEN_STAGES.filter((s, j) => s !== from && j <= i + 1);
  const signed: Stage[] = from === 'PROPOSAL' || from === 'NEGOTIATION' ? ['CONTRACT_SIGNED'] : [];
  return [...open, ...signed, 'LOST'];
}

function moveLocal(cols: BoardColumn[], cardId: string, to: Stage, position: number): BoardColumn[] {
  let moved: Opportunity | undefined;
  const without = cols.map((c) => {
    const idx = c.cards.findIndex((x) => x.id === cardId);
    if (idx < 0) return c;
    moved = c.cards[idx];
    return { ...c, cards: c.cards.filter((x) => x.id !== cardId) };
  });
  if (!moved) return cols;
  const card = { ...moved, stage: to };
  return without.map((c) => {
    if (c.stage !== to) return c;
    const cards = [...c.cards];
    cards.splice(Math.min(position, cards.length), 0, card);
    return { ...c, cards };
  });
}

@Component({
  selector: 'ef-pipeline',
  imports: [...SHARED, FormsModule, ReactiveFormsModule, MatSelectModule, MatMenuModule, CdkDropListGroup, CdkDropList, CdkDrag],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pipeline.html',
  styleUrl: './pipeline.scss',
})
export class PipelinePage {
  private readonly api = inject(CommercialApi);
  private readonly auth = inject(AuthService);
  private readonly confirm = inject(Confirm);
  private readonly toast = inject(Toast);
  private readonly fb = inject(FormBuilder);

  protected readonly search = signal('');
  protected readonly owner = signal('');
  private readonly q = debounced(this.search);

  protected readonly reps = rxResource({ stream: () => this.api.salesReps() });
  protected readonly board = rxResource({
    params: () => ({ q: this.q(), ownerId: this.owner(), limitPerStage: 50 }),
    stream: ({ params }) => this.api.board(params),
  });

  /** Local copy of the board for optimistic moves; resets whenever the server answers. */
  protected readonly columns = linkedSignal<BoardColumn[] | null>(() => (this.board.hasValue() ? (this.board.value()?.columns.map((c) => ({ ...c, cards: [...c.cards] })) ?? null) : null));
  protected readonly pending = signal<ReadonlySet<string>>(new Set());

  protected readonly canWrite = computed(() => this.auth.can('pipelineWrite'));
  private readonly canReopen = computed(() => this.auth.can('pipelineManage'));

  protected readonly stageLabel = STAGE_LABEL;
  protected readonly stages = STAGES;
  protected readonly never = () => false;
  protected readonly int = (v: number) => formatDecimal(v, 0);
  protected readonly money = formatMoney;
  protected readonly moneyC = formatMoneyCompact;

  protected readonly selected = signal<Opportunity | null>(null);
  protected readonly detail = rxResource({
    params: () => this.selected()?.id,
    stream: ({ params }) => (params ? this.api.opportunity(params) : of(undefined)),
  });

  protected readonly signing = signal<PendingSign | null>(null);
  protected readonly proposalForm = this.fb.nonNullable.group({
    monthlyVolumeMwh: ['', [Validators.required, Validators.pattern(/^\d{1,11}([.,]\d{1,3})?$/)]],
    proposedPriceBrlMwh: ['', [Validators.required, Validators.pattern(/^\d{1,10}([.,]\d{1,2})?$/)]],
    termMonths: [12, [Validators.required, Validators.min(1), Validators.max(240)]],
    startDate: ['', [Validators.required, Validators.pattern(/^\d{4}-\d{2}-\d{2}$/)]],
  });

  targets(card: Opportunity): Stage[] {
    return allowedTargets(card.stage, this.canReopen());
  }

  isPending(card: Opportunity): boolean {
    return this.pending().has(card.id);
  }

  readonly canEnter = (drag: CdkDrag<Opportunity>, drop: CdkDropList<Stage>): boolean =>
    drag.data.stage === drop.data || allowedTargets(drag.data.stage, this.canReopen()).includes(drop.data);

  drop(event: CdkDragDrop<Stage, Stage, Opportunity>): void {
    const card = event.item.data;
    const to = event.container.data;
    if (event.previousContainer === event.container && event.previousIndex === event.currentIndex) return;
    this.requestMove(card, to, event.currentIndex);
  }

  /** Keyboard path ("Mover para" menu): append at the top of the target column. */
  moveVia(card: Opportunity, to: Stage): void {
    this.requestMove(card, to, 0);
  }

  private requestMove(card: Opportunity, to: Stage, position: number): void {
    if (!this.canWrite() || this.isPending(card)) return;
    if (to === 'LOST') {
      this.confirm
        .ask({
          title: 'Marcar como perdida',
          message: `Informe o motivo da perda de "${card.title}". Ele alimenta a análise de perdas do funil.`,
          confirmLabel: 'Marcar como perdida',
          tone: 'danger',
          reasonLabel: 'Motivo da perda (mínimo 3 caracteres)',
        })
        .subscribe((r) => {
          if (typeof r !== 'string') return;
          if (r.length < 3) {
            this.toast.info('O motivo da perda precisa ter ao menos 3 caracteres.');
            return;
          }
          this.commit(card, { toStage: to, position, version: card.version, lostReason: r });
        });
      return;
    }
    if (to === 'CONTRACT_SIGNED') {
      this.proposalForm.reset({
        monthlyVolumeMwh: card.monthlyVolumeMwh ?? '',
        proposedPriceBrlMwh: card.proposedPriceBrlMwh ?? '',
        termMonths: card.termMonths ?? 12,
        startDate: card.startDate ?? '',
      });
      this.signing.set({ card, position });
      return;
    }
    this.commit(card, { toStage: to, position, version: card.version });
  }

  confirmSign(): void {
    const s = this.signing();
    if (!s) return;
    if (this.proposalForm.invalid) {
      this.proposalForm.markAllAsTouched();
      return;
    }
    const v = this.proposalForm.getRawValue();
    const proposal: Proposal = {
      monthlyVolumeMwh: v.monthlyVolumeMwh.replace(',', '.'),
      proposedPriceBrlMwh: v.proposedPriceBrlMwh.replace(',', '.'),
      termMonths: Number(v.termMonths),
      startDate: v.startDate,
    };
    this.signing.set(null);
    this.commit(s.card, { toStage: 'CONTRACT_SIGNED', position: s.position, version: s.card.version, proposal });
  }

  private commit(card: Opportunity, body: MoveRequest): void {
    const before = this.columns();
    if (!before) return;
    this.columns.set(moveLocal(before, card.id, body.toStage, body.position));
    this.pending.update((p) => new Set(p).add(card.id));

    this.api.moveOpportunity(card.id, body).subscribe({
      next: (updated) => {
        this.clearPending(card.id);
        this.columns.update((cols) => cols?.map((c) => ({ ...c, cards: c.cards.map((x) => (x.id === updated.id ? updated : x)) })) ?? cols);
        if (this.selected()?.id === updated.id) this.selected.set(updated);
        this.toast.success(`"${updated.title}" movida para ${STAGE_LABEL[updated.stage]}.`);
        // Column totals are computed by the API; refresh them instead of summing on the client.
        if (!this.pending().size) this.board.reload();
      },
      error: (e: unknown) => {
        this.clearPending(card.id);
        this.columns.set(before);
        const conflict = isApiError(e) && e.status === 409;
        this.toast.error(e, conflict ? 'A oportunidade foi alterada por outra pessoa; o quadro foi recarregado' : 'Movimentação desfeita');
        if (conflict || !this.pending().size) this.board.reload();
      },
    });
  }

  private clearPending(id: string): void {
    this.pending.update((p) => {
      const n = new Set(p);
      n.delete(id);
      return n;
    });
  }

  open(card: Opportunity): void {
    this.selected.set(card);
  }
}
