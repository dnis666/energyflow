import { scoreLead } from './lead-scoring.js';

describe('scoreLead', () => {
  it('scores a complete, large industrial referral at the top of the scale', () => {
    const r = scoreLead({ estimatedMonthlyMwh: '2500.000', currentDistributorBillBrl: '600000.00', source: 'INDICACAO', segment: 'INDUSTRIA', cnpj: 'x', email: 'a@b', phone: '1' });
    expect(r).toEqual({ score: 100, breakdown: { volume: 35, bill: 20, source: 15, segment: 15, completeness: 15 } });
  });

  it('uses tier boundaries inclusively', () => {
    expect(scoreLead({ estimatedMonthlyMwh: '1000.000' }).breakdown.volume).toBe(28);
    expect(scoreLead({ estimatedMonthlyMwh: '999.999' }).breakdown.volume).toBe(20);
    expect(scoreLead({ estimatedMonthlyMwh: '10.000' }).breakdown.volume).toBe(5);
    expect(scoreLead({ currentDistributorBillBrl: '30000.00' }).breakdown.bill).toBe(8);
    expect(scoreLead({ currentDistributorBillBrl: '100.00' }).breakdown.bill).toBe(3);
  });

  it('gives zero for missing data and a floor for unknown categories', () => {
    expect(scoreLead({}).score).toBe(0);
    expect(scoreLead({ source: 'OTHER', segment: 'OTHER' }).score).toBe(10);
  });
});
