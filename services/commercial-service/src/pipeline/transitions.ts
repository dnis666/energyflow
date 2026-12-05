import type { Role } from '../auth/principal.js';
import { dec } from '../common/decimal.js';
import { isTerminal, OPEN_STAGES, REOPEN_ROLES, type Stage, WIN_FROM } from './stages.js';

export type TransitionKind = 'REORDER' | 'ADVANCE' | 'REGRESS' | 'LOSE' | 'WIN' | 'REOPEN';

export interface ProposalValues {
  monthlyVolumeMwh?: string | null;
  proposedPriceBrlMwh?: string | null;
  termMonths?: number | null;
  startDate?: string | null;
}

export interface TransitionInput {
  from: Stage;
  to: Stage;
  roles: readonly Role[];
  lostReason?: string | null;
  proposal: ProposalValues;
}

export type TransitionResult =
  | { ok: true; kind: TransitionKind }
  | { ok: false; code: string; message: string; fields?: string[] };

const fail = (code: string, message: string, fields?: string[]): TransitionResult => ({ ok: false, code, message, fields });

export function missingProposalFields(p: ProposalValues): string[] {
  const missing: string[] = [];
  if (!p.monthlyVolumeMwh || dec(p.monthlyVolumeMwh).lte(0)) missing.push('monthlyVolumeMwh');
  if (!p.proposedPriceBrlMwh || dec(p.proposedPriceBrlMwh).lte(0)) missing.push('proposedPriceBrlMwh');
  if (!p.termMonths || p.termMonths < 1) missing.push('termMonths');
  if (!p.startDate) missing.push('startDate');
  return missing;
}

/**
 * Kanban transition rules:
 * - same column → reorder only;
 * - open stages advance one step at a time, and may move back to any earlier open stage;
 * - LOST is reachable from any open stage and requires a reason;
 * - CONTRACT_SIGNED is reachable from PROPOSAL/NEGOTIATION and requires complete proposal values;
 * - terminal stages can only be left through a reopen by SALES_MANAGER/ADMIN (to an open stage).
 */
export function validateTransition(input: TransitionInput): TransitionResult {
  const { from, to, roles } = input;
  if (from === to) return { ok: true, kind: 'REORDER' };

  if (isTerminal(from)) {
    if (!roles.some((r) => REOPEN_ROLES.includes(r))) {
      return fail('terminal-stage', `Opportunity in ${from} can only be reopened by a sales manager`);
    }
    if (isTerminal(to)) return fail('invalid-transition', `Cannot move directly from ${from} to ${to}`);
    return { ok: true, kind: 'REOPEN' };
  }

  if (to === 'LOST') {
    if (!input.lostReason || input.lostReason.trim().length < 3) {
      return fail('lost-reason-required', 'Moving to LOST requires a lostReason', ['lostReason']);
    }
    return { ok: true, kind: 'LOSE' };
  }

  if (to === 'CONTRACT_SIGNED') {
    if (!WIN_FROM.includes(from)) return fail('invalid-transition', `CONTRACT_SIGNED can only be reached from ${WIN_FROM.join(' or ')}`);
    const missing = missingProposalFields(input.proposal);
    if (missing.length) return fail('proposal-required', `CONTRACT_SIGNED requires proposal values: ${missing.join(', ')}`, missing);
    return { ok: true, kind: 'WIN' };
  }

  const fi = OPEN_STAGES.indexOf(from);
  const ti = OPEN_STAGES.indexOf(to);
  if (ti < fi) return { ok: true, kind: 'REGRESS' };
  if (ti === fi + 1) return { ok: true, kind: 'ADVANCE' };
  return fail('invalid-transition', `Cannot skip stages: ${from} → ${to} (next allowed: ${OPEN_STAGES[fi + 1]})`);
}

/** New positions inside the affected columns after moving a card. Pure helper for ordering. */
export function insertAt<T>(list: T[], item: T, position: number): T[] {
  const p = Math.max(0, Math.min(position, list.length));
  return [...list.slice(0, p), item, ...list.slice(p)];
}
