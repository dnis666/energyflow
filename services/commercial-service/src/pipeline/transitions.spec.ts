import { missingProposalFields, validateTransition } from './transitions.js';

const proposal = { monthlyVolumeMwh: '500.000', proposedPriceBrlMwh: '210.50', termMonths: 24, startDate: '2027-01-01' };
const rep = ['SALES_REPRESENTATIVE'] as const;
const manager = ['SALES_MANAGER'] as const;

describe('validateTransition', () => {
  it('treats same-stage moves as reorder', () => {
    expect(validateTransition({ from: 'PROPOSAL', to: 'PROPOSAL', roles: rep, proposal: {} })).toEqual({ ok: true, kind: 'REORDER' });
  });

  it('allows advancing exactly one open stage', () => {
    expect(validateTransition({ from: 'NEW_LEAD', to: 'QUALIFIED_LEAD', roles: rep, proposal: {} })).toEqual({ ok: true, kind: 'ADVANCE' });
    expect(validateTransition({ from: 'PROPOSAL', to: 'NEGOTIATION', roles: rep, proposal: {} })).toEqual({ ok: true, kind: 'ADVANCE' });
  });

  it('rejects skipping stages forward', () => {
    const r = validateTransition({ from: 'NEW_LEAD', to: 'PROPOSAL', roles: rep, proposal: {} });
    expect(r).toMatchObject({ ok: false, code: 'invalid-transition' });
  });

  it('allows moving back to any earlier open stage', () => {
    expect(validateTransition({ from: 'NEGOTIATION', to: 'QUALIFIED_LEAD', roles: rep, proposal: {} })).toEqual({ ok: true, kind: 'REGRESS' });
  });

  it('requires a reason for LOST', () => {
    expect(validateTransition({ from: 'PROPOSAL', to: 'LOST', roles: rep, proposal: {} })).toMatchObject({ ok: false, code: 'lost-reason-required', fields: ['lostReason'] });
    expect(validateTransition({ from: 'PROPOSAL', to: 'LOST', roles: rep, proposal: {}, lostReason: '  ' })).toMatchObject({ ok: false });
    expect(validateTransition({ from: 'NEW_LEAD', to: 'LOST', roles: rep, proposal: {}, lostReason: 'Preço' })).toEqual({ ok: true, kind: 'LOSE' });
  });

  it('requires complete proposal values for CONTRACT_SIGNED', () => {
    const r = validateTransition({ from: 'NEGOTIATION', to: 'CONTRACT_SIGNED', roles: rep, proposal: { monthlyVolumeMwh: '0.000', termMonths: 12 } });
    expect(r).toMatchObject({ ok: false, code: 'proposal-required', fields: ['monthlyVolumeMwh', 'proposedPriceBrlMwh', 'startDate'] });
    expect(validateTransition({ from: 'NEGOTIATION', to: 'CONTRACT_SIGNED', roles: rep, proposal })).toEqual({ ok: true, kind: 'WIN' });
    expect(validateTransition({ from: 'PROPOSAL', to: 'CONTRACT_SIGNED', roles: rep, proposal })).toEqual({ ok: true, kind: 'WIN' });
  });

  it('only reaches CONTRACT_SIGNED from PROPOSAL or NEGOTIATION', () => {
    expect(validateTransition({ from: 'CONTACT_ESTABLISHED', to: 'CONTRACT_SIGNED', roles: rep, proposal })).toMatchObject({ ok: false, code: 'invalid-transition' });
  });

  it('blocks leaving terminal stages unless a manager reopens to an open stage', () => {
    expect(validateTransition({ from: 'LOST', to: 'PROPOSAL', roles: rep, proposal: {} })).toMatchObject({ ok: false, code: 'terminal-stage' });
    expect(validateTransition({ from: 'CONTRACT_SIGNED', to: 'NEGOTIATION', roles: rep, proposal: {} })).toMatchObject({ ok: false, code: 'terminal-stage' });
    expect(validateTransition({ from: 'LOST', to: 'PROPOSAL', roles: manager, proposal: {} })).toEqual({ ok: true, kind: 'REOPEN' });
    expect(validateTransition({ from: 'CONTRACT_SIGNED', to: 'NEGOTIATION', roles: ['ADMIN'], proposal: {} })).toEqual({ ok: true, kind: 'REOPEN' });
    expect(validateTransition({ from: 'LOST', to: 'CONTRACT_SIGNED', roles: manager, proposal })).toMatchObject({ ok: false, code: 'invalid-transition' });
  });

  it('lists missing proposal fields', () => {
    expect(missingProposalFields({})).toEqual(['monthlyVolumeMwh', 'proposedPriceBrlMwh', 'termMonths', 'startDate']);
    expect(missingProposalFields(proposal)).toEqual([]);
  });
});
