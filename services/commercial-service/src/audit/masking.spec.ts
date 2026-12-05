import { applyMask, maskEmail, maskPhone } from './masking.js';

describe('masking', () => {
  it('masks e-mail local part', () => {
    expect(maskEmail('joao.silva@cliente1.example')).toBe('j***@cliente1.example');
    expect(maskEmail('invalid')).toBe('***');
    expect(maskEmail(null)).toBeNull();
  });

  it('keeps only country code and last two digits of phones', () => {
    expect(maskPhone('+55 11 91234-5678')).toBe('+55 *****-**78');
    expect(maskPhone('3333-4444')).toBe('*****-**44');
    expect(maskPhone('123')).toBe('****');
    expect(maskPhone(undefined)).toBeNull();
  });

  it('applies masks only when not authorised', () => {
    const row = { email: 'ana@x.example', phone: '+55 21 99999-0000' };
    expect(applyMask(row, true)).toBe(row);
    expect(applyMask(row, false)).toEqual({ email: 'a***@x.example', phone: '+55 *****-**00' });
  });
});
