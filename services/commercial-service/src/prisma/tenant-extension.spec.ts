import { scopeArgs, TENANT_FIELD } from './tenant-extension.js';

const ORG = '0b7c1c2e-5f6a-4b8e-9a51-6f2d0c1a0001';

describe('tenant scoping', () => {
  it('adds org filter to reads, updates and deletes, overriding any caller value', () => {
    for (const op of ['findMany', 'findFirst', 'findUnique', 'count', 'aggregate', 'groupBy', 'update', 'updateMany', 'delete', 'deleteMany']) {
      expect(scopeArgs('orgId', ORG, op, { where: { id: 'x', orgId: 'other' } }).where).toEqual({ id: 'x', orgId: ORG });
    }
    expect(scopeArgs('orgId', ORG, 'findMany', undefined).where).toEqual({ orgId: ORG });
  });

  it('stamps org on creates, createMany and upserts', () => {
    expect(scopeArgs('orgId', ORG, 'create', { data: { name: 'a', orgId: 'evil' } }).data).toEqual({ name: 'a', orgId: ORG });
    expect(scopeArgs('orgId', ORG, 'createMany', { data: [{ a: 1 }, { a: 2 }] }).data).toEqual([{ a: 1, orgId: ORG }, { a: 2, orgId: ORG }]);
    const up = scopeArgs('orgId', ORG, 'upsert', { where: { id: '1' }, create: { id: '1' }, update: {} });
    expect(up.where).toEqual({ id: '1', orgId: ORG });
    expect(up.create).toEqual({ id: '1', orgId: ORG });
  });

  it('scopes organizations by their own id', () => {
    expect(scopeArgs('id', ORG, 'findFirst', {}).where).toEqual({ id: ORG });
  });

  it('declares a rule for every model', () => {
    expect(TENANT_FIELD.ProcessedEvent).toBeNull();
    expect(Object.values(TENANT_FIELD).filter((v) => v === undefined)).toHaveLength(0);
  });
});
