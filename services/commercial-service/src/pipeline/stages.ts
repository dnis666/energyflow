import type { Role } from '../auth/principal.js';

export const STAGES = ['NEW_LEAD', 'QUALIFIED_LEAD', 'CONTACT_ESTABLISHED', 'PROPOSAL', 'NEGOTIATION', 'CONTRACT_SIGNED', 'LOST'] as const;
export type Stage = (typeof STAGES)[number];
export const OPEN_STAGES: readonly Stage[] = ['NEW_LEAD', 'QUALIFIED_LEAD', 'CONTACT_ESTABLISHED', 'PROPOSAL', 'NEGOTIATION'];
export const TERMINAL_STAGES: readonly Stage[] = ['CONTRACT_SIGNED', 'LOST'];
export const WIN_FROM: readonly Stage[] = ['PROPOSAL', 'NEGOTIATION'];
export const REOPEN_ROLES: readonly Role[] = ['SALES_MANAGER', 'ADMIN'];

/** Default win probability per stage (percent). Used for weighted pipeline and forecast. */
export const STAGE_PROBABILITY: Record<Stage, number> = {
  NEW_LEAD: 5,
  QUALIFIED_LEAD: 10,
  CONTACT_ESTABLISHED: 20,
  PROPOSAL: 40,
  NEGOTIATION: 65,
  CONTRACT_SIGNED: 100,
  LOST: 0,
};

export const isTerminal = (s: Stage): boolean => TERMINAL_STAGES.includes(s);
