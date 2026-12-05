import { InvalidTokenError, toPrincipal } from './jwt-verifier.js';

const org = '11111111-1111-4111-8111-111111111111';
const sub = '7f3e9d10-0000-4000-8000-000000000006';

describe('toPrincipal', () => {
  it('maps sub, org_id and known realm roles', () => {
    const p = toPrincipal({ sub, org_id: org, preferred_username: 'vendedor', realm_access: { roles: ['SALES_REPRESENTATIVE', 'offline_access'] } });
    expect(p).toEqual({ userId: sub, orgId: org, username: 'vendedor', name: undefined, roles: ['SALES_REPRESENTATIVE'] });
  });
  it('rejects tokens without a uuid sub or org_id', () => {
    expect(() => toPrincipal({ org_id: org, preferred_username: 'vendedor' })).toThrow(InvalidTokenError);
    expect(() => toPrincipal({ sub: 'not-a-uuid', org_id: org })).toThrow(InvalidTokenError);
    expect(() => toPrincipal({ sub })).toThrow(InvalidTokenError);
  });
});
